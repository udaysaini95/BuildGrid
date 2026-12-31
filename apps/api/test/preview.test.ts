import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { autoSubmitQueue, evaluationQueue } from "../src/lib/queues.js";
import { redis } from "../src/lib/redis.js";
import {
  getSessionPreviewStatus,
  resetSessionPreviewDb,
  wakeSessionPreview,
} from "../src/modules/preview/preview.service.js";
import { PreviewOrchestrator } from "../src/modules/preview/previewManager.js";
import { createPreviewProxyServer } from "../src/modules/preview/previewProxy.js";
import { seedLocalTemplate } from "../src/modules/repositories/repoImporter.service.js";
import {
  cleanupEmailArtifacts,
  registerVerifiedTestUser,
} from "./helpers/authTestHelper.js";

const FIXED_CONTROLLER = `import { Movie } from "../models/Movie.js";

export async function listMovies(_req, res) {
  const movies = await Movie.find({}).sort({ rating: -1 }).lean();
  return res.status(200).json({ movies });
}

export async function searchMovies(req, res) {
  const { q, genre, minYear, maxYear } = req.query;
  const filter = {};
  if (q) {
    const regex = new RegExp(String(q), "i");
    filter.$or = [{ title: regex }, { cast: regex }];
  }
  if (genre) filter.genres = String(genre);
  if (minYear || maxYear) {
    filter.releaseYear = {};
    if (minYear) filter.releaseYear.$gte = Number(minYear);
    if (maxYear) filter.releaseYear.$lte = Number(maxYear);
  }
  const movies = await Movie.find(filter).sort({ rating: -1 }).lean();
  return res.status(200).json({ movies });
}

export async function createMovie(req, res) {
  const { title, releaseYear } = req.body ?? {};
  if (!title || typeof releaseYear !== "number") {
    return res.status(400).json({ error: "title and numeric releaseYear required" });
  }
  const movie = await Movie.create(req.body);
  return res.status(201).json({ movie });
}

export async function addMovieReview(req, res) {
  const { id } = req.params;
  const { reviewerName, rating, comment } = req.body ?? {};
  const movie = await Movie.findById(id);
  if (!movie) return res.status(404).json({ error: "Movie not found" });
  if (movie.reviews.some((r) => r.reviewerName.toLowerCase() === String(reviewerName).toLowerCase())) {
    return res.status(409).json({ error: "Duplicate reviewer" });
  }
  movie.reviews.push({ reviewerName, rating, comment });
  await movie.save();
  return res.status(201).json({ movie });
}
`;

test("Phase 2 Virtual Browser: lazy boot, live sync, Reset DB, origin headers, capacity 503, idle sleep & re-wake", async (t) => {
  const seeded = await seedLocalTemplate("moviedb", { publish: true });
  const capturedOtps = new Map<string, string>();
  const app = await buildApp({
    onOtpIssued: ({ email, code }) => {
      capturedOtps.set(email, code);
    },
  });

  const orchestrator = new PreviewOrchestrator({
    idleTimeoutMs: 1800,
    maxConcurrentGlobal: 1,
    publicBaseUrl: "http://127.0.0.1:4199",
  });
  const proxyServer = createPreviewProxyServer(orchestrator);

  await new Promise<void>((resolve) => {
    proxyServer.listen(0, "127.0.0.1", () => resolve());
  });
  const proxyPort = (proxyServer.address() as AddressInfo).port;
  const baseProxy = `http://127.0.0.1:${proxyPort}`;

  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const emailA = `prev-a-${suffix}@buildgrid.dev`;
  const emailB = `prev-b-${suffix}@buildgrid.dev`;

  t.after(async () => {
    await orchestrator.stopAll();
    proxyServer.close();

    const users = await prisma.user.findMany({
      where: { email: { in: [emailA, emailB] } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    if (userIds.length > 0) {
      const sessions = await prisma.assessmentSession.findMany({
        where: { userId: { in: userIds } },
        select: { id: true, autoSubmitJobId: true },
      });
      for (const s of sessions) {
        if (s.autoSubmitJobId) {
          await autoSubmitQueue.getJob(s.autoSubmitJobId).then((j) => j?.remove()).catch(() => {});
        }
      }
      const sessionIds = sessions.map((s) => s.id);
      if (sessionIds.length > 0) {
        await prisma.evaluationRun.deleteMany({ where: { sessionId: { in: sessionIds } } });
        await prisma.workspaceSnapshot.deleteMany({ where: { sessionId: { in: sessionIds } } });
        await prisma.assessmentSession.deleteMany({ where: { id: { in: sessionIds } } });
      }
    }

    await cleanupEmailArtifacts([emailA, emailB]);
    await prisma.user.deleteMany({ where: { email: { in: [emailA, emailB] } } });
    await app.close();
    await evaluationQueue.close();
    await autoSubmitQueue.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  const regA = await registerVerifiedTestUser(app, capturedOtps, {
    email: emailA,
    password: "Password123!",
    displayName: "Preview Cand A",
  });
  const tokenA = regA.accessToken;
  const userAId = regA.user.id;

  const regB = await registerVerifiedTestUser(app, capturedOtps, {
    email: emailB,
    password: "Password123!",
    displayName: "Preview Cand B",
  });
  const tokenB = regB.accessToken;
  const userBId = regB.user.id;

  const startA = await app.inject({
    method: "POST",
    url: `/api/assessments/${seeded.assessmentId}/sessions`,
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  const sessionAId = (startA.json() as { sessionId: string }).sessionId;

  const startB = await app.inject({
    method: "POST",
    url: `/api/assessments/${seeded.assessmentId}/sessions`,
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  const sessionBId = (startB.json() as { sessionId: string }).sessionId;

  // Locked frontend path cannot be edited by candidate
  const lockCheck = await app.inject({
    method: "PATCH",
    url: `/api/sessions/${sessionAId}/workspace`,
    headers: { Authorization: `Bearer ${tokenA}` },
    payload: {
      expectedRevision: 1,
      upserts: { "frontend/index.html": "<script>alert(1)</script>" },
    },
  });
  assert.equal(lockCheck.statusCode, 403);

  // 1. Lazy boot: preview starts SLEEPING before user opens Virtual Browser
  const initStatus = await getSessionPreviewStatus(userAId, sessionAId, orchestrator);
  assert.equal(initStatus.supported, true);
  assert.equal(initStatus.status, "SLEEPING");

  // 2. Wake preview -> verify isolated origin HTML + <base> rewrite + baseline search bug
  const awake = await wakeSessionPreview(userAId, sessionAId, orchestrator, 1800);
  assert.equal(awake.status, "RUNNING");
  assert.ok(awake.previewToken);

  const htmlRes = await fetch(`${baseProxy}/p/${awake.previewToken}/`);
  assert.equal(htmlRes.status, 200);
  assert.ok((htmlRes.headers.get("content-security-policy") ?? "").includes("frame-ancestors"));
  assert.equal(htmlRes.headers.get("x-frame-options"), null);
  assert.equal(htmlRes.headers.get("set-cookie"), null);
  const html = await htmlRes.text();
  assert.ok(html.includes(`<base href="/p/${awake.previewToken}/" />`));

  const assetRes = await fetch(`${baseProxy}/p/${awake.previewToken}/app.js`);
  assert.equal(assetRes.status, 200);
  assert.ok((assetRes.headers.get("content-type") ?? "").includes("javascript"));

  const buggySearchRes = await fetch(
    `${baseProxy}/p/${awake.previewToken}/api/movies/search?q=lantern`
  );
  assert.equal(buggySearchRes.status, 200);
  const buggyData = (await buggySearchRes.json()) as { movies: unknown[] };
  assert.equal(buggyData.movies.length, 0);

  // 3. Global concurrency cap returns 503 PREVIEW_CAPACITY_REACHED when full
  await assert.rejects(
    () => wakeSessionPreview(userBId, sessionBId, orchestrator, 1800),
    (err: { statusCode?: number; code?: string }) =>
      err.statusCode === 503 && err.code === "PREVIEW_CAPACITY_REACHED"
  );

  // IDOR check
  await assert.rejects(
    () => getSessionPreviewStatus(userBId, sessionAId, orchestrator),
    (err: { statusCode?: number }) => err.statusCode === 403
  );

  // 4. Live sync candidate fix -> search immediately works & UI sees newly created movie
  const patchOk = await app.inject({
    method: "PATCH",
    url: `/api/sessions/${sessionAId}/workspace`,
    headers: { Authorization: `Bearer ${tokenA}` },
    payload: {
      expectedRevision: 1,
      upserts: { "backend/controllers/movieController.js": FIXED_CONTROLLER },
    },
  });
  assert.equal(patchOk.statusCode, 200);

  const synced = await orchestrator.syncIfAwake({
    sessionId: sessionAId,
    modifiedFiles: { "backend/controllers/movieController.js": FIXED_CONTROLLER },
    deletedFiles: [],
    lockedPaths: ["test/**", "frontend/**", "package.json", "package-lock.json", "buildgrid.json"],
    revision: 2,
  });
  assert.equal(synced, true);

  const fixedSearchRes = await fetch(
    `${baseProxy}/p/${awake.previewToken}/api/movies/search?q=lantern`
  );
  const fixedData = (await fixedSearchRes.json()) as { movies: Array<{ title: string }> };
  assert.equal(fixedData.movies.length, 1);
  assert.equal(fixedData.movies[0]!.title, "The Copper Lantern");

  // Add movie via live backend API, verify count=4, then Reset Sample DB restores count=3
  const addRes = await fetch(`${baseProxy}/p/${awake.previewToken}/api/movies`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "Solaris Echo",
      cast: ["Nora Cho"],
      genres: ["Sci-Fi"],
      releaseYear: 2024,
      rating: 8.5,
    }),
  });
  assert.equal(addRes.status, 201);

  const afterAddList = (await (
    await fetch(`${baseProxy}/p/${awake.previewToken}/api/movies`)
  ).json()) as { movies: unknown[] };
  assert.equal(afterAddList.movies.length, 4);

  await resetSessionPreviewDb(userAId, sessionAId, orchestrator);
  const afterResetList = (await (
    await fetch(`${baseProxy}/p/${awake.previewToken}/api/movies`)
  ).json()) as { movies: unknown[] };
  assert.equal(afterResetList.movies.length, 3);

  // 5. Idle sleep removes container, proxy shows 503 sleeping, re-wake preserves saved code
  await new Promise((r) => setTimeout(r, 2000));
  const swept = await orchestrator.sweepExpired();
  assert.equal(swept, 1);

  const sleepingRes = await fetch(`${baseProxy}/p/${awake.previewToken}/`);
  assert.equal(sleepingRes.status, 503);
  assert.ok((await sleepingRes.text()).includes("Virtual Browser Sleeping"));

  const psCheck = spawnSync(
    "docker",
    ["ps", "-a", "--filter", `name=bg-prev-${sessionAId.slice(0, 8)}`, "--format", "{{.Names}}"],
    { encoding: "utf8" }
  );
  assert.equal(psCheck.stdout.trim(), "");

  const rewoken = await wakeSessionPreview(userAId, sessionAId, orchestrator, 1800);
  assert.equal(rewoken.status, "RUNNING");
  const rewokenSearch = (await (
    await fetch(`${baseProxy}/p/${rewoken.previewToken}/api/movies/search?q=lantern`)
  ).json()) as { movies: Array<{ title: string }> };
  assert.equal(rewokenSearch.movies[0]!.title, "The Copper Lantern");
});
