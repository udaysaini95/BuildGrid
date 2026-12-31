import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { EVALUATION_QUEUE_NAME, type EvalJobPayload } from "@buildgrid/shared";
import { Queue } from "bullmq";
import { createAutoSubmitWorker } from "../src/autoSubmit.worker.js";
import { prisma, redisConnection, redisPublisher } from "../src/clients.js";
import { runInSandboxContainer } from "../src/dockerRunner.js";
import { createEvaluationWorker, normalizeEvaluationResults } from "../src/eval.worker.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOLUTION_DIR = path.resolve(__dirname, "../../../solutions/moviedb-search");
const WORKING_CONTROLLER = fs.readFileSync(
  path.join(SOLUTION_DIR, "backend/controllers/movieController.js"),
  "utf8"
);
const WORKING_RATE_LIMITER = fs.readFileSync(
  path.join(SOLUTION_DIR, "backend/middleware/rateLimiter.js"),
  "utf8"
);
const WORKING_OVERLAY = {
  "backend/controllers/movieController.js": WORKING_CONTROLLER,
  "backend/middleware/rateLimiter.js": WORKING_RATE_LIMITER,
};
const _UNUSED_LEGACY = `

export async function listMovies(_req, res) {
  try {
    const movies = await Movie.find({}).sort({ rating: -1 }).lean();
    return res.status(200).json({ movies });
  } catch {
    return res.status(500).json({ error: "Failed to list movies" });
  }
}

export async function searchMovies(req, res) {
  try {
    const { q, genre, minYear, maxYear } = req.query;
    const filter = {};
    if (q) {
      const regex = new RegExp(String(q), "i");
      filter.$or = [{ title: regex }, { cast: regex }];
    }
    if (genre) {
      filter.genres = String(genre);
    }
    if (minYear || maxYear) {
      filter.releaseYear = {};
      if (minYear) filter.releaseYear.$gte = Number(minYear);
      if (maxYear) filter.releaseYear.$lte = Number(maxYear);
    }
    const movies = await Movie.find(filter).sort({ rating: -1 }).lean();
    return res.status(200).json({ movies });
  } catch {
    return res.status(500).json({ error: "Search failed" });
  }
}

export async function createMovie(req, res) {
  try {
    const { title, releaseYear } = req.body ?? {};
    if (!title || typeof releaseYear !== "number") {
      return res.status(400).json({ error: "title and numeric releaseYear required" });
    }
    const movie = await Movie.create(req.body);
    return res.status(201).json({ movie });
  } catch {
    return res.status(500).json({ error: "Failed to create movie" });
  }
}

export async function addMovieReview(req, res) {
  try {
    const { id } = req.params;
    const { reviewerName, rating, comment } = req.body ?? {};
    const movie = await Movie.findById(id);
    if (!movie) return res.status(404).json({ error: "Movie not found" });

    const duplicate = movie.reviews.some(
      (r) => r.reviewerName.toLowerCase() === String(reviewerName).toLowerCase()
    );
    if (duplicate) {
      return res.status(409).json({ error: "Duplicate reviewer" });
    }

    movie.reviews.push({ reviewerName, rating, comment });
    await movie.save();
    return res.status(201).json({ movie });
  } catch {
    return res.status(500).json({ error: "Failed to add review" });
  }
}
`;

async function waitForRunTerminal(runId: string, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const run = await prisma.evaluationRun.findUnique({
      where: { id: runId },
      include: { testResults: true },
    });
    if (
      run &&
      ["COMPLETED", "FAILED_TESTS", "TIMED_OUT", "OOM_KILLED", "INFRA_ERROR"].includes(run.status)
    ) {
      return run;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for run ${runId}`);
}

test("Docker + MongoDB sandbox evaluation, anti-tamper lock restore, timeout cleanup, and auto-submit", async (t) => {
  const evalQueue = new Queue<EvalJobPayload>(EVALUATION_QUEUE_NAME, {
    connection: redisConnection,
  });
  await evalQueue.drain(true);
  const evalWorker = createEvaluationWorker();
  const autoSubmitWorker = createAutoSubmitWorker();

  const assessment = await prisma.assessment.findFirst({
    where: { repositoryVersion: { slug: "moviedb-search" } },
    include: { repositoryVersion: true, testCases: true },
  });
  assert.ok(assessment, "Run seed:moviedb before worker E2E test");

  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const user = await prisma.user.create({
    data: {
      email: `worker-e2e-${suffix}@buildgrid.dev`,
      role: "CANDIDATE",
      profile: {
        create: { displayName: "Worker Tester", handle: `wk-${suffix}` },
      },
    },
  });

  t.after(async () => {
    const sessions = await prisma.assessmentSession.findMany({
      where: { userId: user.id },
      select: { id: true },
    });
    const sessionIds = sessions.map((s) => s.id);
    if (sessionIds.length > 0) {
      await prisma.evaluationRun.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await prisma.workspaceSnapshot.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await prisma.assessmentSession.deleteMany({ where: { id: { in: sessionIds } } });
    }
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
    await prisma.repositoryVersion
      .update({ where: { id: assessment.repositoryVersionId }, data: { validationStatus: "VALIDATED" } })
      .catch(() => {});
    await evalWorker.close();
    await autoSubmitWorker.close();
    await evalQueue.close();
    await prisma.$disconnect();
    redisConnection.disconnect();
    redisPublisher.disconnect();
  });

  // 1. Baseline code (unmodified) + attempted tampered test file must still fail buggy tests (0/5)
  const baselineRes = await runInSandboxContainer({
    evaluationRunId: `base-${suffix}`,
    baseImageRef: assessment.repositoryVersion.baseImageRef,
    modifiedFiles: {
      // Malicious attempt to overwrite test file in snapshot; run-eval must restore baseline!
      "test/movie.test.js": `import { it, expect } from "vitest"; it("fake", () => expect(true).toBe(true));`,
    },
    deletedFiles: [],
    lockedPaths: assessment.repositoryVersion.lockedPaths,
    timeoutMs: 35000,
  });
  assert.equal(
    baselineRes.terminalStatus,
    "FAILED_TESTS",
    `baseline safeLogs:\n${baselineRes.safeLogs}`
  );
  assert.equal(baselineRes.totalCount, 5, `baseline safeLogs:\n${baselineRes.safeLogs}`);
  assert.equal(
    baselineRes.passedCount,
    0,
    `baseline results: ${JSON.stringify(baselineRes.testResults)}\nsafeLogs:\n${baselineRes.safeLogs}`
  );

  // 2. Working fix via BullMQ worker pipeline scores 5/5 and marks FINAL_SUBMISSION COMPLETED
  const session = await prisma.assessmentSession.create({
    data: {
      userId: user.id,
      assessmentId: assessment.id,
      attemptNumber: 1,
      status: "EVALUATING_FINAL",
      expiresAt: new Date(Date.now() + 40 * 60 * 1000),
      submittedAt: new Date(),
      submissionReason: "MANUAL",
      workspaceState: {
        create: {
          modifiedFiles: WORKING_OVERLAY,
          deletedFiles: [],
          revision: 2,
          totalBytes:
            Buffer.byteLength(WORKING_CONTROLLER) + Buffer.byteLength(WORKING_RATE_LIMITER),
        },
      },
    },
  });

  const snap = await prisma.workspaceSnapshot.create({
    data: {
      sessionId: session.id,
      digest: crypto.randomBytes(16).toString("hex"),
      modifiedFiles: WORKING_OVERLAY,
      deletedFiles: [],
    },
  });

  const runRecord = await prisma.evaluationRun.create({
    data: {
      sessionId: session.id,
      snapshotId: snap.id,
      evalType: "FINAL_SUBMISSION",
      idempotencyKey: `test-final-${session.id}`,
      status: "QUEUED",
      totalCount: assessment.testCases.length,
    },
  });

  await evalQueue.add("eval-run", {
    evaluationRunId: runRecord.id,
    sessionId: session.id,
    snapshotId: snap.id,
    evalType: "FINAL_SUBMISSION",
    slug: assessment.repositoryVersion.slug,
    baseImageRef: assessment.repositoryVersion.baseImageRef,
    lockedPaths: assessment.repositoryVersion.lockedPaths,
    timeoutMs: 35000,
  });

  const doneRun = await waitForRunTerminal(runRecord.id);
  assert.equal(doneRun.status, "COMPLETED", `safeLogs:\n${doneRun.safeLogs}`);
  assert.equal(doneRun.passedCount, 5);
  assert.equal(doneRun.totalCount, 5);

  const updatedSession = await prisma.assessmentSession.findUnique({
    where: { id: session.id },
  });
  assert.equal(updatedSession?.status, "COMPLETED");
  assert.equal(updatedSession?.finalPassedCount, 5);

  // 3. Infinite loop kills container cleanly at timeout with zero orphan containers left
  const infRes = await runInSandboxContainer({
    evaluationRunId: `inf-${suffix}`,
    baseImageRef: assessment.repositoryVersion.baseImageRef,
    modifiedFiles: {
      "backend/controllers/movieController.js": "while (true) {}",
    },
    deletedFiles: [],
    lockedPaths: assessment.repositoryVersion.lockedPaths,
    timeoutMs: 3000,
  });
  assert.equal(infRes.terminalStatus, "TIMED_OUT");

  const psCheck = spawnSync(
    "docker",
    ["ps", "-a", "--filter", `name=bg-eval-inf-${suffix.slice(0, 4)}`, "--format", "{{.Names}}"],
    { encoding: "utf8" }
  );
  assert.equal(psCheck.stdout.trim(), "");

  // 4. Auto-submit worker transitions ACTIVE session -> COMPLETED (AUTO_TIMEOUT)
  const autoSession = await prisma.assessmentSession.create({
    data: {
      userId: user.id,
      assessmentId: assessment.id,
      attemptNumber: 2,
      status: "ACTIVE",
      expiresAt: new Date(Date.now() + 1000),
      workspaceState: {
        create: {
          modifiedFiles: WORKING_OVERLAY,
          deletedFiles: [],
          revision: 1,
          totalBytes:
            Buffer.byteLength(WORKING_CONTROLLER) + Buffer.byteLength(WORKING_RATE_LIMITER),
        },
      },
    },
  });

  const autoQueue = new Queue<{ sessionId: string }>("buildgrid-autosubmit", {
    connection: redisConnection,
  });
  await autoQueue.add("auto-submit", { sessionId: autoSession.id }, { delay: 50 });

  let autoCompleted = null;
  const startWait = Date.now();
  while (Date.now() - startWait < 45000) {
    const s = await prisma.assessmentSession.findUnique({ where: { id: autoSession.id } });
    if (s?.status === "COMPLETED") {
      autoCompleted = s;
      break;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  await autoQueue.close();

  assert.ok(autoCompleted, "Auto-submit worker did not complete session in time");
  assert.equal(autoCompleted.submissionReason, "AUTO_TIMEOUT");
  assert.equal(autoCompleted.finalPassedCount, 5);

  // 5. Network egress blocked & fork/process spam contained with zero orphan containers
  const forkBombCode = `
import { spawn } from "node:child_process";
export async function listMovies(_req, res) {
  let netOk = false;
  try { await fetch("https://example.com"); netOk = true; } catch {}
  for (let i = 0; i < 400; i++) {
    try { spawn("node", ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); } catch {}
  }
  return res.status(200).json({ netOk, movies: [] });
}
export async function searchMovies(_req, res) { return res.status(200).json({ movies: [] }); }
export async function createMovie(_req, res) { return res.status(400).json({}); }
export async function addMovieReview(_req, res) { return res.status(404).json({}); }
`;
  const secRes = await runInSandboxContainer({
    evaluationRunId: `sec-${suffix}`,
    baseImageRef: assessment.repositoryVersion.baseImageRef,
    modifiedFiles: { "backend/controllers/movieController.js": forkBombCode },
    deletedFiles: [],
    lockedPaths: assessment.repositoryVersion.lockedPaths,
    timeoutMs: 6000,
  });
  assert.ok(
    ["FAILED_TESTS", "TIMED_OUT", "OOM_KILLED"].includes(secRes.terminalStatus),
    `Unexpected security run status: ${secRes.terminalStatus}`
  );

  const secPsCheck = spawnSync(
    "docker",
    ["ps", "-a", "--filter", `name=bg-eval-sec-${suffix.slice(0, 4)}`, "--format", "{{.Names}}"],
    { encoding: "utf8" }
  );
  assert.equal(secPsCheck.stdout.trim(), "");

  // 6. ADMIN_VALIDATION baseline run keeps validationStatus VALIDATED and records 0/5
  const adminValSession = await prisma.assessmentSession.create({
    data: {
      userId: user.id,
      assessmentId: assessment.id,
      attemptNumber: 0,
      status: "COMPLETED",
      expiresAt: new Date(),
    },
  });
  const adminValSnap = await prisma.workspaceSnapshot.create({
    data: {
      sessionId: adminValSession.id,
      digest: `admin-val-${suffix}`,
      modifiedFiles: {},
      deletedFiles: [],
    },
  });
  const adminValRun = await prisma.evaluationRun.create({
    data: {
      sessionId: adminValSession.id,
      snapshotId: adminValSnap.id,
      evalType: "ADMIN_VALIDATION",
      idempotencyKey: `admin-val-test-${suffix}`,
      status: "QUEUED",
      totalCount: assessment.testCases.length,
    },
  });

  await prisma.repositoryVersion.update({
    where: { id: assessment.repositoryVersionId },
    data: { validationStatus: "VALIDATING" },
  });

  await evalQueue.add("eval-run", {
    evaluationRunId: adminValRun.id,
    sessionId: adminValSession.id,
    snapshotId: adminValSnap.id,
    evalType: "ADMIN_VALIDATION",
    slug: assessment.repositoryVersion.slug,
    baseImageRef: assessment.repositoryVersion.baseImageRef,
    lockedPaths: assessment.repositoryVersion.lockedPaths,
    timeoutMs: 35000,
  });

  const adminValDone = await waitForRunTerminal(adminValRun.id);
  assert.equal(adminValDone.status, "FAILED_TESTS");
  assert.equal(adminValDone.passedCount, 0);
  assert.equal(adminValDone.totalCount, 5);

  const refreshedRepo = await prisma.repositoryVersion.findUnique({
    where: { id: assessment.repositoryVersionId },
  });
  assert.equal(refreshedRepo?.validationStatus, "VALIDATED");
});

test("normalizeEvaluationResults marks un-run tests from crashed suites as FAILED", () => {
  const defs = [
    { id: "d1", title: "Test A" },
    { id: "d2", title: "Test B" },
    { id: "d3", title: "Test C" },
  ];
  const normalized = normalizeEvaluationResults(defs, {
    terminalStatus: "FAILED_TESTS",
    safeLogs: "Error: Cannot find module './cache/redisCache.js'",
    totalCount: 1,
    testResults: [
      {
        title: "Test A",
        status: "PASSED",
        durationMs: 4,
        failureSummary: null,
      },
    ],
  });

  assert.equal(normalized.totalCount, 3);
  assert.equal(normalized.passedCount, 1);
  assert.equal(normalized.normalizedResults.length, 3);
  assert.equal(normalized.normalizedResults[0]?.status, "PASSED");
  assert.equal(normalized.normalizedResults[1]?.status, "FAILED");
  assert.equal(normalized.normalizedResults[2]?.status, "FAILED");
  assert.match(normalized.normalizedResults[1]?.failureSummary ?? "", /Cannot find module/);
});
