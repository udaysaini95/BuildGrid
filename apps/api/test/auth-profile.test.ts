import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { notificationQueue } from "../src/lib/queues.js";
import { redis } from "../src/lib/redis.js";
import { otpChallengeKey } from "../src/modules/auth/otpStore.js";
import {
  cleanupEmailArtifacts,
  registerVerifiedTestUser,
} from "./helpers/authTestHelper.js";

function extractCookieValue(
  setCookieHeader: string | string[] | undefined,
  name: string
): string | null {
  const headers = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  for (const header of headers) {
    if (header.startsWith(`${name}=`)) {
      const firstPart = header.split(";")[0];
      return firstPart ? firstPart.slice(name.length + 1) : null;
    }
  }
  return null;
}

test("Auth lifecycle & OTP bot protection: disposable check, 202 pending, cooldown, 5-attempt lockout, expiry, verify, JWT, refresh rotation, profile CRUD", async (t) => {
  const capturedOtps = new Map<string, string>();
  const app = await buildApp({
    onOtpIssued: ({ email, code }) => {
      capturedOtps.set(email, code);
    },
  });

  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const email = `test-${suffix}@buildgrid.dev`;
  const email2 = `test2-${suffix}@buildgrid.dev`;
  const disposableEmail = `bot-${suffix}@mailinator.com`;

  t.after(async () => {
    await cleanupEmailArtifacts([email, email2, disposableEmail]);
    await prisma.user.deleteMany({
      where: { email: { in: [email, email2, disposableEmail] } },
    });
    await app.close();
    await notificationQueue.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  // 0. Bot / disposable email domains blocked before sending OTP
  const disposableRes = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: disposableEmail,
      password: "StrongPassword123!",
      displayName: "Disposable Bot",
    },
  });
  assert.equal(disposableRes.statusCode, 400);
  assert.equal(disposableRes.json().error.code, "DISPOSABLE_EMAIL_NOT_ALLOWED");

  // 1a. Register returns 202 pending without creating User or issuing tokens
  const startRes = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email,
      password: "StrongPassword123!",
      displayName: "Uday Saini",
    },
  });
  assert.equal(startRes.statusCode, 202, startRes.body);
  const startBody = startRes.json() as {
    verificationRequired: boolean;
    email: string;
    expiresInSec: number;
    resendCooldownSec: number;
  };
  assert.equal(startBody.verificationRequired, true);
  assert.equal(startBody.email, email);
  assert.equal(startBody.expiresInSec, 600);
  assert.equal(startBody.resendCooldownSec, 60);

  const userBeforeVerify = await prisma.user.findUnique({ where: { email } });
  assert.equal(userBeforeVerify, null, "Unverified signup must not create a User row");

  const unverifiedLogin = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email, password: "StrongPassword123!" },
  });
  assert.equal(unverifiedLogin.statusCode, 401);

  const firstOtp = capturedOtps.get(email);
  assert.match(firstOtp ?? "", /^\d{6}$/);

  // 1b. Immediate resend blocked by 60s cooldown
  const cooldownRes = await app.inject({
    method: "POST",
    url: "/api/auth/register/resend-otp",
    payload: { email },
  });
  assert.equal(cooldownRes.statusCode, 429);
  assert.equal(cooldownRes.json().error.code, "OTP_COOLDOWN");

  // Verify Redis stores challenge with TTL and backdate lastSentAtMs > 60s
  const otpKey = otpChallengeKey(email);
  const ttlSec = await redis.ttl(otpKey);
  assert.ok(ttlSec > 0 && ttlSec <= 600, `Expected Redis TTL 1..600s, got ${ttlSec}`);
  await redis.hset(otpKey, "lastSentAtMs", String(Date.now() - 65_000));

  const resendRes = await app.inject({
    method: "POST",
    url: "/api/auth/register/resend-otp",
    payload: { email },
  });
  assert.equal(resendRes.statusCode, 200, resendRes.body);
  const rotatedOtp = capturedOtps.get(email);
  assert.match(rotatedOtp ?? "", /^\d{6}$/);

  // 1c. Brute-force guard: 5 wrong attempts delete Redis challenge immediately
  const badCode = rotatedOtp === "000000" ? "999999" : "000000";
  for (let i = 1; i <= 4; i++) {
    const wrongRes = await app.inject({
      method: "POST",
      url: "/api/auth/register/verify-otp",
      payload: { email, code: badCode },
    });
    assert.equal(wrongRes.statusCode, 400);
    assert.equal(wrongRes.json().error.code, "INVALID_OTP");
  }

  const fifthWrongRes = await app.inject({
    method: "POST",
    url: "/api/auth/register/verify-otp",
    payload: { email, code: badCode },
  });
  assert.equal(fifthWrongRes.statusCode, 429);
  assert.equal(fifthWrongRes.json().error.code, "OTP_MAX_ATTEMPTS");
  assert.equal(await redis.exists(otpKey), 0);

  // 1d. Expired challenge rejected cleanly
  const reStart = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email,
      password: "StrongPassword123!",
      displayName: "Uday Saini",
    },
  });
  assert.equal(reStart.statusCode, 202);
  const expiredOtp = capturedOtps.get(email)!;
  await redis.hset(otpKey, "expiresAtMs", String(Date.now() - 1000));
  const expiredRes = await app.inject({
    method: "POST",
    url: "/api/auth/register/verify-otp",
    payload: { email, code: expiredOtp },
  });
  assert.equal(expiredRes.statusCode, 400);
  assert.equal(expiredRes.json().error.code, "OTP_EXPIRED");
  assert.equal(await redis.exists(otpKey), 0);

  // 1e. Fresh OTP verification creates verified User, issues tokens + cookie, blocks replay
  const finalStart = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email,
      password: "StrongPassword123!",
      displayName: "Uday Saini",
    },
  });
  assert.equal(finalStart.statusCode, 202);
  const validOtp = capturedOtps.get(email)!;

  const verifyRes = await app.inject({
    method: "POST",
    url: "/api/auth/register/verify-otp",
    payload: { email, code: validOtp },
  });
  assert.equal(verifyRes.statusCode, 201, verifyRes.body);
  const regBody = verifyRes.json() as {
    accessToken: string;
    user: { id: string; email: string; profile: { handle: string } };
  };
  assert.ok(regBody.accessToken);
  assert.equal(regBody.user.email, email);
  const refreshCookie1 = extractCookieValue(
    verifyRes.headers["set-cookie"] as string[],
    "buildgrid_refresh"
  );
  assert.ok(refreshCookie1);

  const createdUser = await prisma.user.findUnique({ where: { email } });
  assert.ok(createdUser?.emailVerifiedAt, "Verified registration must set emailVerifiedAt");

  // Replay of already-consumed OTP rejected
  const replayOtpRes = await app.inject({
    method: "POST",
    url: "/api/auth/register/verify-otp",
    payload: { email, code: validOtp },
  });
  assert.equal(replayOtpRes.statusCode, 400);

  // 2. Duplicate registration blocked
  const dupRes = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email,
      password: "StrongPassword123!",
      displayName: "Duplicate",
    },
  });
  assert.equal(dupRes.statusCode, 409);

  // 3. Unauthenticated profile rejected
  const unauthProfile = await app.inject({
    method: "GET",
    url: "/api/profile",
  });
  assert.equal(unauthProfile.statusCode, 401);

  // 4. Authenticated profile fetch & update
  const profRes = await app.inject({
    method: "GET",
    url: "/api/profile",
    headers: { Authorization: `Bearer ${regBody.accessToken}` },
  });
  assert.equal(profRes.statusCode, 200);

  const customHandle = `uday-${suffix}`.slice(0, 30);
  const patchRes = await app.inject({
    method: "PATCH",
    url: "/api/profile",
    headers: { Authorization: `Bearer ${regBody.accessToken}` },
    payload: {
      displayName: "Uday S.",
      handle: customHandle,
      bio: "Building BuildGrid backend.",
      githubUrl: "https://github.com/udaysaini95",
    },
  });
  assert.equal(patchRes.statusCode, 200);
  const patchBody = patchRes.json() as { profile: { handle: string; bio: string } };
  assert.equal(patchBody.profile.handle, customHandle);

  // 5. Handle collision across second verified user returns 409
  const user2 = await registerVerifiedTestUser(app, capturedOtps, {
    email: email2,
    password: "StrongPassword123!",
    displayName: "Second User",
  });
  const collideRes = await app.inject({
    method: "PATCH",
    url: "/api/profile",
    headers: { Authorization: `Bearer ${user2.accessToken}` },
    payload: { handle: customHandle },
  });
  assert.equal(collideRes.statusCode, 409);

  // 6. Refresh token rotation works and issues a new token
  const refreshRes = await app.inject({
    method: "POST",
    url: "/api/auth/refresh",
    cookies: { buildgrid_refresh: refreshCookie1! },
  });
  assert.equal(refreshRes.statusCode, 200);
  const refreshCookie2 = extractCookieValue(
    refreshRes.headers["set-cookie"] as string[],
    "buildgrid_refresh"
  );
  assert.ok(refreshCookie2);
  assert.notEqual(refreshCookie2, refreshCookie1);

  // 7. Replaying old rotated refreshCookie1 triggers family revocation!
  const replayRes = await app.inject({
    method: "POST",
    url: "/api/auth/refresh",
    cookies: { buildgrid_refresh: refreshCookie1! },
  });
  assert.equal(replayRes.statusCode, 401);

  // And even the newer refreshCookie2 in the same compromised family is now revoked!
  const afterCompromiseRes = await app.inject({
    method: "POST",
    url: "/api/auth/refresh",
    cookies: { buildgrid_refresh: refreshCookie2! },
  });
  assert.equal(afterCompromiseRes.statusCode, 401);

  // 8. Login with wrong password fails, valid password works, logout revokes
  const badLogin = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email, password: "WrongPassword123" },
  });
  assert.equal(badLogin.statusCode, 401);

  const goodLogin = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email, password: "StrongPassword123!" },
  });
  assert.equal(goodLogin.statusCode, 200);
  const loginCookie = extractCookieValue(
    goodLogin.headers["set-cookie"] as string[],
    "buildgrid_refresh"
  );
  assert.ok(loginCookie);

  const logoutRes = await app.inject({
    method: "POST",
    url: "/api/auth/logout",
    cookies: { buildgrid_refresh: loginCookie! },
  });
  assert.equal(logoutRes.statusCode, 200);

  const postLogoutRefresh = await app.inject({
    method: "POST",
    url: "/api/auth/refresh",
    cookies: { buildgrid_refresh: loginCookie! },
  });
  assert.equal(postLogoutRefresh.statusCode, 401);

  // 9. Public catalog returns clean assessments array
  const catRes = await app.inject({ method: "GET", url: "/api/assessments" });
  assert.equal(catRes.statusCode, 200);
  assert.ok(Array.isArray((catRes.json() as { assessments: unknown[] }).assessments));
});
