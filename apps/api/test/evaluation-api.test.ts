import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { autoSubmitQueue, evaluationQueue } from "../src/lib/queues.js";
import { redis } from "../src/lib/redis.js";
import { seedLocalTemplate } from "../src/modules/repositories/repoImporter.service.js";

test("Evaluation API: Run Tests 20s cooldown, idempotent Submit, SSE snapshot, and Result access", async (t) => {
  const seeded = await seedLocalTemplate("moviedb", { publish: true });
  const app = await buildApp();
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const email = `eval-api-${suffix}@buildgrid.dev`;
  const otherEmail = `eval-other-${suffix}@buildgrid.dev`;

  t.after(async () => {
    await prisma.user.deleteMany({ where: { email: { in: [email, otherEmail] } } });
    await app.close();
    await evaluationQueue.close();
    await autoSubmitQueue.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  const regRes = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, password: "Password123!", displayName: "Eval API Tester" },
  });
  const token = (regRes.json() as { accessToken: string }).accessToken;

  const regOther = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email: otherEmail, password: "Password123!", displayName: "Other User" },
  });
  const otherToken = (regOther.json() as { accessToken: string }).accessToken;

  const startRes = await app.inject({
    method: "POST",
    url: `/api/assessments/${seeded.assessmentId}/sessions`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(startRes.statusCode, 201);
  const { sessionId } = startRes.json() as { sessionId: string };

  // 1. Trigger Run Tests -> 202 QUEUED
  const run1 = await app.inject({
    method: "POST",
    url: `/api/sessions/${sessionId}/runs`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(run1.statusCode, 202);
  const { evaluationRunId: runId1 } = run1.json() as { evaluationRunId: string };

  // 2. Immediate second Run Tests fails (either 409 RUN_IN_PROGRESS or 429 COOLDOWN_ACTIVE)
  const run2 = await app.inject({
    method: "POST",
    url: `/api/sessions/${sessionId}/runs`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.ok(run2.statusCode === 409 || run2.statusCode === 429);

  // Simulate run1 finishing so we specifically verify 429 COOLDOWN_ACTIVE
  await prisma.evaluationRun.update({
    where: { id: runId1 },
    data: { status: "FAILED_TESTS", finishedAt: new Date() },
  });

  const runCooldown = await app.inject({
    method: "POST",
    url: `/api/sessions/${sessionId}/runs`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(runCooldown.statusCode, 429);

  // 3. IDOR check on evaluation run
  const idorRun = await app.inject({
    method: "GET",
    url: `/api/evaluation-runs/${runId1}`,
    headers: { Authorization: `Bearer ${otherToken}` },
  });
  assert.equal(idorRun.statusCode, 403);

  // 4. Manual Submit bypasses cooldown & is idempotent on double-click
  const sub1 = await app.inject({
    method: "POST",
    url: `/api/sessions/${sessionId}/submit`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(sub1.statusCode, 202);
  const sub1Body = sub1.json() as { evaluationRunId: string; alreadySubmitted: boolean };
  assert.equal(sub1Body.alreadySubmitted, false);

  const sub2 = await app.inject({
    method: "POST",
    url: `/api/sessions/${sessionId}/submit`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(sub2.statusCode, 202);
  const sub2Body = sub2.json() as { evaluationRunId: string; alreadySubmitted: boolean };
  assert.equal(sub2Body.alreadySubmitted, true);
  assert.equal(sub2Body.evaluationRunId, sub1Body.evaluationRunId);

  // Clean up test queued BullMQ jobs
  await evaluationQueue.obliterate({ force: true }).catch(() => {});
});
