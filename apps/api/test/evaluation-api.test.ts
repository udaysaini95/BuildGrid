import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { autoSubmitQueue, evaluationQueue } from "../src/lib/queues.js";
import { redis } from "../src/lib/redis.js";
import { seedLocalTemplate } from "../src/modules/repositories/repoImporter.service.js";

test("Evaluation API: Run Tests 20s cooldown, in-flight lock, idempotent Submit, and IDOR access", async (t) => {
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

  // 1. Deterministic 20s cooldown test (without racing any background worker)
  await prisma.assessmentSession.update({
    where: { id: sessionId },
    data: { lastRunAt: new Date() },
  });

  const cooldownRes = await app.inject({
    method: "POST",
    url: `/api/sessions/${sessionId}/runs`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(cooldownRes.statusCode, 429, cooldownRes.body);

  // 2. Deterministic in-flight run guard (409 RUN_IN_PROGRESS)
  const snap = await prisma.workspaceSnapshot.create({
    data: {
      sessionId,
      digest: crypto.randomBytes(16).toString("hex"),
      modifiedFiles: {},
      deletedFiles: [],
    },
  });
  const inflightRun = await prisma.evaluationRun.create({
    data: {
      sessionId,
      snapshotId: snap.id,
      evalType: "VISIBLE_RUN",
      idempotencyKey: `inflight-${sessionId}`,
      status: "EXECUTING",
      totalCount: 5,
    },
  });

  const inFlightRes = await app.inject({
    method: "POST",
    url: `/api/sessions/${sessionId}/runs`,
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(inFlightRes.statusCode, 409, inFlightRes.body);

  await prisma.evaluationRun.update({
    where: { id: inflightRun.id },
    data: { status: "FAILED_TESTS", finishedAt: new Date() },
  });

  // 3. IDOR check on evaluation run
  const idorRun = await app.inject({
    method: "GET",
    url: `/api/evaluation-runs/${inflightRun.id}`,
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
});
