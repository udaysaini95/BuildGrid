import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { autoSubmitQueue, evaluationQueue } from "../src/lib/queues.js";
import { redis } from "../src/lib/redis.js";
import { renderFallbackPreviewSvg } from "../src/modules/repositories/previewSnapshot.js";
import { seedLocalTemplate } from "../src/modules/repositories/repoImporter.service.js";
import {
  cleanupEmailArtifacts,
  registerVerifiedTestUser,
} from "./helpers/authTestHelper.js";

test("Sessions, JSONB workspace diff, file locks, IDOR isolation, and 3-attempt limit", async (t) => {
  const seeded = await seedLocalTemplate("moviedb", { publish: true });
  const capturedOtps = new Map<string, string>();
  const app = await buildApp({
    onOtpIssued: ({ email, code }) => {
      capturedOtps.set(email, code);
    },
  });
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const emailA = `cand-a-${suffix}@buildgrid.dev`;
  const emailB = `cand-b-${suffix}@buildgrid.dev`;

  t.after(async () => {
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
    displayName: "Candidate A",
  });
  const tokenA = regA.accessToken;

  const regB = await registerVerifiedTestUser(app, capturedOtps, {
    email: emailB,
    password: "Password123!",
    displayName: "Candidate B",
  });
  const tokenB = regB.accessToken;

  // 1. Start attempt 1 for User A
  const startRes = await app.inject({
    method: "POST",
    url: `/api/assessments/${seeded.assessmentId}/sessions`,
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(startRes.statusCode, 201);
  const { sessionId, attemptNumber } = startRes.json() as {
    sessionId: string;
    attemptNumber: number;
  };
  assert.equal(attemptNumber, 1);

  // Calling start again while attempt 1 is ACTIVE resumes instead of burning attempt 2
  const resumeRes = await app.inject({
    method: "POST",
    url: `/api/assessments/${seeded.assessmentId}/sessions`,
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(resumeRes.statusCode, 200);
  assert.equal((resumeRes.json() as { sessionId: string }).sessionId, sessionId);

  // 2. Fetch merged workspace and verify locked files
  const wsRes = await app.inject({
    method: "GET",
    url: `/api/sessions/${sessionId}`,
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(wsRes.statusCode, 200);
  const wsBody = wsRes.json() as {
    revision: number;
    files: Array<{ path: string; locked: boolean }>;
  };
  assert.equal(wsBody.revision, 1);
  assert.equal(
    wsBody.files.find((f) => f.path === "test/movie.test.js")?.locked,
    true
  );
  assert.equal(
    wsBody.files.find((f) => f.path === "backend/controllers/movieController.js")?.locked,
    false
  );

  // 3. Edit unlocked file + create new helper inside backend/
  const saveRes = await app.inject({
    method: "PATCH",
    url: `/api/sessions/${sessionId}/workspace`,
    headers: { Authorization: `Bearer ${tokenA}` },
    payload: {
      expectedRevision: 1,
      upserts: {
        "backend/controllers/movieController.js": "// fixed controller",
        "backend/utils/queryHelper.js": "export const buildFilter = () => ({});",
      },
    },
  });
  assert.equal(saveRes.statusCode, 200);
  assert.equal((saveRes.json() as { revision: number }).revision, 2);

  // Verify persisted on reload
  const reloadRes = await app.inject({
    method: "GET",
    url: `/api/sessions/${sessionId}`,
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  const reloadedFiles = (
    reloadRes.json() as { files: Array<{ path: string; content: string }> }
  ).files;
  assert.equal(
    reloadedFiles.find((f) => f.path === "backend/utils/queryHelper.js")?.content,
    "export const buildFilter = () => ({});"
  );

  // 4. Stale expectedRevision rejected with 409
  const staleRes = await app.inject({
    method: "PATCH",
    url: `/api/sessions/${sessionId}/workspace`,
    headers: { Authorization: `Bearer ${tokenA}` },
    payload: {
      expectedRevision: 1,
      upserts: { "backend/utils/queryHelper.js": "// stale" },
    },
  });
  assert.equal(staleRes.statusCode, 409);

  // 5. Security guards: locked files, path traversal, outside creatableRoots
  const lockEdit = await app.inject({
    method: "PATCH",
    url: `/api/sessions/${sessionId}/workspace`,
    headers: { Authorization: `Bearer ${tokenA}` },
    payload: {
      expectedRevision: 2,
      upserts: { "test/movie.test.js": "// hacked" },
    },
  });
  assert.equal(lockEdit.statusCode, 403);

  const traversalEdit = await app.inject({
    method: "PATCH",
    url: `/api/sessions/${sessionId}/workspace`,
    headers: { Authorization: `Bearer ${tokenA}` },
    payload: {
      expectedRevision: 2,
      upserts: { "../evil.js": "// escape" },
    },
  });
  assert.equal(traversalEdit.statusCode, 400);

  const rootCreate = await app.inject({
    method: "PATCH",
    url: `/api/sessions/${sessionId}/workspace`,
    headers: { Authorization: `Bearer ${tokenA}` },
    payload: {
      expectedRevision: 2,
      upserts: { "outside.js": "// disallowed root" },
    },
  });
  assert.equal(rootCreate.statusCode, 403);

  // 6. IDOR: User B cannot read, save, or run terminal on User A's session
  const idorRead = await app.inject({
    method: "GET",
    url: `/api/sessions/${sessionId}`,
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert.equal(idorRead.statusCode, 403);

  const idorWrite = await app.inject({
    method: "PATCH",
    url: `/api/sessions/${sessionId}/workspace`,
    headers: { Authorization: `Bearer ${tokenB}` },
    payload: { expectedRevision: 2, upserts: {} },
  });
  assert.equal(idorWrite.statusCode, 403);

  // 7. Terminal allowlist checks
  const termLs = await app.inject({
    method: "POST",
    url: `/api/sessions/${sessionId}/terminal/exec`,
    headers: { Authorization: `Bearer ${tokenA}` },
    payload: { command: "ls backend/utils" },
  });
  assert.equal(termLs.statusCode, 200);
  assert.ok((termLs.json() as { output: string }).output.includes("queryHelper.js"));

  const termBlocked = await app.inject({
    method: "POST",
    url: `/api/sessions/${sessionId}/terminal/exec`,
    headers: { Authorization: `Bearer ${tokenA}` },
    payload: { command: "rm -rf /" },
  });
  assert.equal(termBlocked.statusCode, 200);
  assert.equal((termBlocked.json() as { exitCode: number }).exitCode, 126);

  // 8. Enforce fixed 3 attempts limit
  await prisma.assessmentSession.update({
    where: { id: sessionId },
    data: { status: "COMPLETED", submittedAt: new Date() },
  });

  for (const expectedAttempt of [2, 3]) {
    const nextRes = await app.inject({
      method: "POST",
      url: `/api/assessments/${seeded.assessmentId}/sessions`,
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(nextRes.statusCode, 201);
    const nextBody = nextRes.json() as { sessionId: string; attemptNumber: number };
    assert.equal(nextBody.attemptNumber, expectedAttempt);
    await prisma.assessmentSession.update({
      where: { id: nextBody.sessionId },
      data: { status: "COMPLETED", submittedAt: new Date() },
    });
  }

  const attempt4Res = await app.inject({
    method: "POST",
    url: `/api/assessments/${seeded.assessmentId}/sessions`,
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(attempt4Res.statusCode, 403);

  // 9. Catalog previewImageUrl & fallback SVG snapshot checks
  const listRes = await app.inject({
    method: "GET",
    url: "/api/assessments",
  });
  assert.equal(listRes.statusCode, 200);
  const catalog = (
    listRes.json() as {
      assessments: Array<{ slug: string; difficulty: "EASY" | "MEDIUM" | "HARD"; previewImageUrl: string }>;
    }
  ).assessments;
  const rank: Record<string, number> = { EASY: 0, MEDIUM: 1, HARD: 2 };
  for (let i = 1; i < catalog.length; i += 1) {
    assert.ok(
      (rank[catalog[i - 1]!.difficulty] ?? 99) <= (rank[catalog[i]!.difficulty] ?? 99),
      `Expected Easy->Hard ordering, got ${catalog[i - 1]!.difficulty} before ${catalog[i]!.difficulty}`
    );
  }
  const movieDb = catalog.find((item) => item.slug === "moviedb-search");
  assert.ok(movieDb?.previewImageUrl.startsWith("/previews/moviedb-search.png"));

  const snapRes = await app.inject({
    method: "GET",
    url: "/api/assessments/moviedb-search/preview-snapshot",
  });
  assert.equal(snapRes.statusCode, 200);
  assert.equal(snapRes.headers["cross-origin-resource-policy"], "cross-origin");
  assert.equal(snapRes.headers["content-type"], "image/png");

  const svgFallback = renderFallbackPreviewSvg({
    slug: "custom-app",
    title: "Custom <App> & API",
    stackTags: ["Node.js", "Express"],
    hasPreviewSupport: false,
    tests: [{ title: "Returns 200 on /health" }],
  });
  assert.ok(svgFallback.includes("<svg"));
  assert.ok(svgFallback.includes("Custom &lt;App&gt; &amp; API"));
});
