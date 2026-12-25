import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import test from "node:test";
import { EVALUATION_QUEUE_NAME, type EvalJobPayload } from "@buildgrid/shared";
import { Queue } from "bullmq";
import { createAutoSubmitWorker } from "../src/autoSubmit.worker.js";
import { prisma, redisConnection, redisPublisher } from "../src/clients.js";
import { runInSandboxContainer } from "../src/dockerRunner.js";
import { createEvaluationWorker } from "../src/eval.worker.js";

const WORKING_CONTROLLER = `import { Movie } from "../models/Movie.js";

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
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
    await evalWorker.close();
    await autoSubmitWorker.close();
    await evalQueue.close();
    await prisma.$disconnect();
    redisConnection.disconnect();
    redisPublisher.disconnect();
  });

  // 1. Baseline code (unmodified) + attempted tampered test file must still fail buggy tests (1/5)
  const baselineRes = await runInSandboxContainer({
    evaluationRunId: `base-${suffix}`,
    baseImageRef: assessment.repositoryVersion.baseImageRef,
    modifiedFiles: {
      // Malicious attempt to overwrite test file in snapshot; run-eval must restore baseline!
      "test/movie.test.js": `import { it, expect } from "vitest"; it("fake", () => expect(true).toBe(true));`,
    },
    deletedFiles: [],
    lockedPaths: assessment.repositoryVersion.lockedPaths,
    timeoutMs: 30000,
  });
  assert.equal(baselineRes.terminalStatus, "FAILED_TESTS");
  assert.equal(baselineRes.totalCount, 5);
  assert.equal(baselineRes.passedCount, 1);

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
          modifiedFiles: { "backend/controllers/movieController.js": WORKING_CONTROLLER },
          deletedFiles: [],
          revision: 2,
          totalBytes: Buffer.byteLength(WORKING_CONTROLLER),
        },
      },
    },
  });

  const snap = await prisma.workspaceSnapshot.create({
    data: {
      sessionId: session.id,
      digest: crypto.randomBytes(16).toString("hex"),
      modifiedFiles: { "backend/controllers/movieController.js": WORKING_CONTROLLER },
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
    timeoutMs: 30000,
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
          modifiedFiles: { "backend/controllers/movieController.js": WORKING_CONTROLLER },
          deletedFiles: [],
          revision: 1,
          totalBytes: Buffer.byteLength(WORKING_CONTROLLER),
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
});
