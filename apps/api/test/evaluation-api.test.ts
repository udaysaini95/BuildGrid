import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { autoSubmitQueue, evaluationQueue } from "../src/lib/queues.js";
import { redis } from "../src/lib/redis.js";
import { seedLocalTemplate } from "../src/modules/repositories/repoImporter.service.js";
import {
  cleanupEmailArtifacts,
  registerVerifiedTestUser,
} from "./helpers/authTestHelper.js";

test("Evaluation API: Run Tests 20s cooldown, in-flight lock, idempotent Submit, and IDOR access", async (t) => {
  const seeded = await seedLocalTemplate("moviedb", { publish: true });
  const capturedOtps = new Map<string, string>();
  const app = await buildApp({
    onOtpIssued: ({ email, code }) => {
      capturedOtps.set(email, code);
    },
  });
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const email = `eval-api-${suffix}@buildgrid.dev`;
  const otherEmail = `eval-other-${suffix}@buildgrid.dev`;

  t.after(async () => {
    const users = await prisma.user.findMany({
      where: { email: { in: [email, otherEmail] } },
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
        const runs = await prisma.evaluationRun.findMany({
          where: { sessionId: { in: sessionIds } },
          select: { id: true },
        });
        for (const r of runs) {
          await evaluationQueue.getJob(r.id).then((j) => j?.remove()).catch(() => {});
        }
        await prisma.evaluationRun.deleteMany({ where: { sessionId: { in: sessionIds } } });
        await prisma.workspaceSnapshot.deleteMany({ where: { sessionId: { in: sessionIds } } });
        await prisma.assessmentSession.deleteMany({ where: { id: { in: sessionIds } } });
      }
    }
    await cleanupEmailArtifacts([email, otherEmail]);
    await prisma.user.deleteMany({ where: { email: { in: [email, otherEmail] } } });
    await app.close();
    await evaluationQueue.close();
    await autoSubmitQueue.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  const regBody = await registerVerifiedTestUser(app, capturedOtps, {
    email,
    password: "Password123!",
    displayName: "Eval API Tester",
  });
  const token = regBody.accessToken;

  const regOther = await registerVerifiedTestUser(app, capturedOtps, {
    email: otherEmail,
    password: "Password123!",
    displayName: "Other User",
  });
  const otherToken = regOther.accessToken;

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
