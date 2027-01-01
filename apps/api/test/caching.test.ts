import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { notificationQueue } from "../src/lib/queues.js";
import { redis } from "../src/lib/redis.js";
import {
  ASSESSMENT_CATALOG_CACHE_KEY,
  assessmentDetailCacheKey,
  invalidateAssessmentCatalogCache,
} from "../src/modules/assessments/assessmentCache.js";
import { otpChallengeKey } from "../src/modules/auth/otpStore.js";
import {
  cleanupEmailArtifacts,
  registerVerifiedTestUser,
} from "./helpers/authTestHelper.js";

test("Redis caching: assessment catalog/detail Cache-Aside, pagination, user-attempt isolation, invalidation, and concurrent Redis OTP atomicity", async (t) => {
  const capturedOtps = new Map<string, string>();
  const app = await buildApp({
    onOtpIssued: ({ email, code }) => {
      capturedOtps.set(email, code);
    },
  });

  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const emailA = `cache-a-${suffix}@buildgrid.dev`;
  const emailB = `cache-b-${suffix}@buildgrid.dev`;
  const emailRace = `cache-race-${suffix}@buildgrid.dev`;

  t.after(async () => {
    await cleanupEmailArtifacts([emailA, emailB, emailRace]);
    await prisma.user.deleteMany({
      where: { email: { in: [emailA, emailB, emailRace] } },
    });
    await app.close();
    await notificationQueue.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  // 1. Cold start catalog fetch MISS -> HIT + Redis TTL populated + trimmed list payload
  await invalidateAssessmentCatalogCache();
  assert.equal(await redis.exists(ASSESSMENT_CATALOG_CACHE_KEY), 0);

  const missRes = await app.inject({ method: "GET", url: "/api/assessments" });
  assert.equal(missRes.statusCode, 200);
  assert.equal(missRes.headers["x-cache"], "MISS");
  const ttlCatalog = await redis.ttl(ASSESSMENT_CATALOG_CACHE_KEY);
  assert.ok(ttlCatalog > 0 && ttlCatalog <= 300, `Unexpected catalog TTL ${ttlCatalog}`);

  const missBody = missRes.json() as {
    assessments: Array<{
      id: string;
      slug: string;
      testCount: number;
      testCases: unknown[];
    }>;
    meta: { cacheStatus: string; total: number };
  };
  assert.equal(missBody.meta.cacheStatus, "MISS");
  assert.ok(missBody.assessments.length >= 1);
  for (const item of missBody.assessments) {
    assert.ok(item.testCases.length <= 3, "Catalog list should only carry preview test cases");
  }

  const hitRes = await app.inject({ method: "GET", url: "/api/assessments" });
  assert.equal(hitRes.statusCode, 200);
  assert.equal(hitRes.headers["x-cache"], "HIT");

  // 2. Pagination & difficulty filtering work directly off cached catalog
  const pageRes = await app.inject({
    method: "GET",
    url: "/api/assessments?difficulty=EASY&page=1&limit=1",
  });
  assert.equal(pageRes.statusCode, 200);
  assert.equal(pageRes.headers["x-cache"], "HIT");
  const pageBody = pageRes.json() as {
    assessments: Array<{ difficulty: string }>;
    meta: { page: number; limit: number };
  };
  assert.equal(pageBody.meta.page, 1);
  assert.equal(pageBody.meta.limit, 1);
  if (pageBody.assessments.length > 0) {
    assert.equal(pageBody.assessments[0]!.difficulty, "EASY");
  }

  // 3. Slug detail endpoint MISS -> HIT + carries full testCases
  const targetSlug = missBody.assessments[0]!.slug;
  const detailKey = assessmentDetailCacheKey(targetSlug);
  assert.equal(await redis.exists(detailKey), 0);

  const detailMiss = await app.inject({
    method: "GET",
    url: `/api/assessments/${encodeURIComponent(targetSlug)}`,
  });
  assert.equal(detailMiss.statusCode, 200);
  assert.equal(detailMiss.headers["x-cache"], "MISS");
  const detailBody = detailMiss.json() as {
    assessment: { id: string; testCases: unknown[] };
  };
  assert.equal(detailBody.assessment.testCases.length, missBody.assessments[0]!.testCount);

  const detailHit = await app.inject({
    method: "GET",
    url: `/api/assessments/${encodeURIComponent(targetSlug)}`,
  });
  assert.equal(detailHit.statusCode, 200);
  assert.equal(detailHit.headers["x-cache"], "HIT");

  // 4. Shared Redis cache isolates userAttempts cleanly per authenticated user
  const userA = await registerVerifiedTestUser(app, capturedOtps, {
    email: emailA,
    password: "StrongPassword123!",
    displayName: "Cache User A",
  });
  const userB = await registerVerifiedTestUser(app, capturedOtps, {
    email: emailB,
    password: "StrongPassword123!",
    displayName: "Cache User B",
  });

  const startSessRes = await app.inject({
    method: "POST",
    url: `/api/assessments/${detailBody.assessment.id}/sessions`,
    headers: { Authorization: `Bearer ${userA.accessToken}` },
  });
  assert.equal(startSessRes.statusCode, 201);

  const listUserA = await app.inject({
    method: "GET",
    url: "/api/assessments",
    headers: { Authorization: `Bearer ${userA.accessToken}` },
  });
  assert.equal(listUserA.headers["x-cache"], "HIT");
  const itemA = (
    listUserA.json() as { assessments: Array<{ slug: string; userAttempts: unknown[] }> }
  ).assessments.find((x) => x.slug === targetSlug);
  assert.equal(itemA?.userAttempts.length, 1);

  const listUserB = await app.inject({
    method: "GET",
    url: "/api/assessments",
    headers: { Authorization: `Bearer ${userB.accessToken}` },
  });
  assert.equal(listUserB.headers["x-cache"], "HIT");
  const itemB = (
    listUserB.json() as { assessments: Array<{ slug: string; userAttempts: unknown[] }> }
  ).assessments.find((x) => x.slug === targetSlug);
  assert.equal(itemB?.userAttempts.length, 0, "Cached catalog must never leak user A sessions to user B");

  // 5. Cache invalidation evicts catalog & slug detail cleanly
  await invalidateAssessmentCatalogCache(targetSlug);
  assert.equal(await redis.exists(ASSESSMENT_CATALOG_CACHE_KEY), 0);
  assert.equal(await redis.exists(detailKey), 0);

  const afterInvalidation = await app.inject({ method: "GET", url: "/api/assessments" });
  assert.equal(afterInvalidation.headers["x-cache"], "MISS");

  // 6. Concurrent Redis Lua OTP verify consumes OTP exactly once
  const raceStart = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: emailRace,
      password: "StrongPassword123!",
      displayName: "Race Candidate",
    },
  });
  assert.equal(raceStart.statusCode, 202);
  const raceOtp = capturedOtps.get(emailRace)!;
  assert.equal(await redis.exists(otpChallengeKey(emailRace)), 1);

  const [r1, r2] = await Promise.all([
    app.inject({
      method: "POST",
      url: "/api/auth/register/verify-otp",
      payload: { email: emailRace, code: raceOtp },
    }),
    app.inject({
      method: "POST",
      url: "/api/auth/register/verify-otp",
      payload: { email: emailRace, code: raceOtp },
    }),
  ]);

  const statuses = [r1.statusCode, r2.statusCode].sort((a, b) => a - b);
  assert.equal(statuses[0], 201, `Expected 1 success (201), got ${statuses.join(",")}`);
  assert.ok(
    [400, 409].includes(statuses[1]!),
    `Expected duplicate concurrent verify to fail cleanly (400/409), got ${statuses[1]}`
  );
  assert.equal(await redis.exists(otpChallengeKey(emailRace)), 0);
});
