import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import { prisma } from "../../src/lib/prisma.js";
import { notificationQueue } from "../../src/lib/queues.js";
import { redis } from "../../src/lib/redis.js";
import { otpChallengeKey } from "../../src/modules/auth/otpStore.js";

export interface TestAuthUserPayload {
  accessToken: string;
  user: {
    id: string;
    email: string;
    role: string;
    profile: {
      displayName: string;
      handle: string;
      avatarUrl: string | null;
    };
  };
}

export async function registerVerifiedTestUser(
  app: FastifyInstance,
  capturedOtps: Map<string, string>,
  input: { email: string; password: string; displayName: string }
): Promise<TestAuthUserPayload> {
  const startRes = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: input,
  });
  assert.equal(startRes.statusCode, 202, startRes.body);

  const normalizedEmail = input.email.trim().toLowerCase();
  const code = capturedOtps.get(normalizedEmail);
  assert.ok(code, `Expected captured OTP code for ${normalizedEmail}`);

  const verifyRes = await app.inject({
    method: "POST",
    url: "/api/auth/register/verify-otp",
    payload: { email: normalizedEmail, code },
  });
  assert.equal(verifyRes.statusCode, 201, verifyRes.body);
  return verifyRes.json() as TestAuthUserPayload;
}

export async function cleanupEmailArtifacts(emails: string[]): Promise<void> {
  const normalized = emails.map((e) => e.trim().toLowerCase());
  const rows = await prisma.emailDelivery.findMany({
    where: { recipientEmail: { in: normalized } },
    select: { idempotencyKey: true },
  });
  for (const row of rows) {
    await notificationQueue
      .getJob(row.idempotencyKey.replace(/:/g, "_"))
      .then((j) => j?.remove())
      .catch(() => {});
  }
  if (normalized.length > 0) {
    await redis.del(...normalized.map((e) => otpChallengeKey(e))).catch(() => {});
  }
  await prisma.emailDelivery.deleteMany({ where: { recipientEmail: { in: normalized } } });
  await prisma.emailOtpChallenge.deleteMany({ where: { email: { in: normalized } } });
  await prisma.emailSuppression.deleteMany({ where: { email: { in: normalized } } });
}
