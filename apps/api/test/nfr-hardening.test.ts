import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { AdminImportRepositorySchema } from "@buildgrid/shared";
import { buildApp } from "../src/app.js";
import { isAllowlistedAdminEmail } from "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import { autoSubmitQueue, evaluationQueue } from "../src/lib/queues.js";
import { redis } from "../src/lib/redis.js";
import { seedLocalTemplate } from "../src/modules/repositories/repoImporter.service.js";
import { loadOrSynthesizeManifest } from "../src/modules/repositories/templateLoader.js";
import {
  cleanupEmailArtifacts,
  registerVerifiedTestUser,
} from "./helpers/authTestHelper.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MONOREPO_ROOT = path.resolve(__dirname, "../../..");

test("NFR & Admin Hardening: RBAC, release gate, payload limits, double-submit CAS, rate limit, security headers", async (t) => {
  const seeded = await seedLocalTemplate("moviedb", { publish: true });
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const candEmail = `nfr-cand-${suffix}@buildgrid.dev`;
  const adminEmail = `nfr-admin-${suffix}@buildgrid.dev`;
  const tempTemplateSlug = `test-nfr-${suffix}`;
  const tempTemplateDir = path.join(MONOREPO_ROOT, "templates", tempTemplateSlug);

  let createdCustomAssessmentId: string | null = null;
  let createdCustomRepoId: string | null = null;

  const capturedOtps = new Map<string, string>();
  const app = await buildApp({
    onOtpIssued: ({ email, code }) => {
      capturedOtps.set(email, code);
    },
  });
  const strictRateApp = await buildApp({
    authRateLimitMax: 3,
    rateLimitNamespace: `nfr-${suffix}`,
  });

  t.after(async () => {
    await fs.rm(tempTemplateDir, { recursive: true, force: true }).catch(() => {});

    const users = await prisma.user.findMany({
      where: { email: { in: [candEmail, adminEmail] } },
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

    if (createdCustomAssessmentId) {
      await prisma.evaluationRun.deleteMany({
        where: { session: { assessmentId: createdCustomAssessmentId } },
      });
      await prisma.workspaceSnapshot.deleteMany({
        where: { session: { assessmentId: createdCustomAssessmentId } },
      });
      await prisma.assessmentSession.deleteMany({
        where: { assessmentId: createdCustomAssessmentId },
      });
      await prisma.assessment
        .delete({ where: { id: createdCustomAssessmentId } })
        .catch(() => {});
    }

    if (createdCustomRepoId) {
      await prisma.repositoryVersion
        .delete({ where: { id: createdCustomRepoId } })
        .catch(() => {});
    }

    await cleanupEmailArtifacts([candEmail, adminEmail]);
    await prisma.user.deleteMany({
      where: { email: { in: [candEmail, adminEmail] } },
    });

    await strictRateApp.close();
    await app.close();
    await evaluationQueue.close();
    await autoSubmitQueue.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  // 1. NFR-SEC-01: Baseline Security Response Headers
  const healthRes = await app.inject({ method: "GET", url: "/health" });
  assert.equal(healthRes.statusCode, 200);
  assert.equal(healthRes.headers["x-content-type-options"], "nosniff");
  assert.equal(healthRes.headers["x-frame-options"], "DENY");
  assert.equal(healthRes.headers["referrer-policy"], "strict-origin-when-cross-origin");
  assert.ok(String(healthRes.headers["permissions-policy"]).includes("camera=()"));

  // Register Candidate & Admin user
  const candReg = await registerVerifiedTestUser(app, capturedOtps, {
    email: candEmail,
    password: "Password123!",
    displayName: "Candidate",
  });
  const candToken = candReg.accessToken;

  await registerVerifiedTestUser(app, capturedOtps, {
    email: adminEmail,
    password: "Password123!",
    displayName: "Admin",
  });

  await prisma.user.update({
    where: { email: adminEmail },
    data: { role: "ADMIN" },
  });

  // Refresh/re-login so JWT gets ADMIN claim
  const adminLogin = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: adminEmail, password: "Password123!" },
  });
  assert.equal(adminLogin.statusCode, 200);
  const adminToken = (adminLogin.json() as { accessToken: string }).accessToken;

  // 2. Admin RBAC: unauthenticated 401 & candidate 403
  const unauthAdmin = await app.inject({ method: "GET", url: "/api/admin/overview" });
  assert.equal(unauthAdmin.statusCode, 401);

  const candAdmin = await app.inject({
    method: "GET",
    url: "/api/admin/overview",
    headers: { Authorization: `Bearer ${candToken}` },
  });
  assert.equal(candAdmin.statusCode, 403);

  const candReset = await app.inject({
    method: "POST",
    url: "/api/admin/demo/reset",
    headers: { Authorization: `Bearer ${candToken}` },
    payload: { confirm: "RESET_DEMO" },
  });
  assert.equal(candReset.statusCode, 403);

  // 3. Input validation blocks non-HTTPS gitUrl and path-traversal template slug
  const badGitImport = await app.inject({
    method: "POST",
    url: "/api/admin/repositories/import",
    headers: { Authorization: `Bearer ${adminToken}` },
    payload: {
      sourceType: "GIT",
      gitUrl: "file:///etc/passwd",
      commitSha: "abcdef1234",
    },
  });
  assert.equal(badGitImport.statusCode, 400);

  const badSlugImport = await app.inject({
    method: "POST",
    url: "/api/admin/repositories/import",
    headers: { Authorization: `Bearer ${adminToken}` },
    payload: {
      sourceType: "LOCAL_TEMPLATE",
      templateSlug: "../../secret",
    },
  });
  assert.equal(badSlugImport.statusCode, 400);

  // 4. Multi-repo import -> Publish Gate (400 VALIDATION_REQUIRED) -> Validate -> Publish
  await fs.mkdir(path.join(tempTemplateDir, "backend"), { recursive: true });
  await fs.mkdir(path.join(tempTemplateDir, "test"), { recursive: true });
  await fs.writeFile(
    path.join(tempTemplateDir, "buildgrid.json"),
    JSON.stringify({
      slug: tempTemplateSlug,
      title: "Temp Cart Service Challenge",
      description: "Temporary 2-test assessment verifying variable test counts and release gate.",
      difficulty: "MEDIUM",
      stackTags: ["Node.js", "Express", "Testing"],
      testCases: [
        { id: "t1", title: "Adds item to cart", briefSummary: "POST /cart creates item" },
        { id: "t2", title: "Calculates totals", briefSummary: "GET /cart computes total" },
      ],
    })
  );
  await fs.writeFile(
    path.join(tempTemplateDir, "backend", "cart.js"),
    "export function total(items) { return items.length; }\n"
  );
  await fs.writeFile(
    path.join(tempTemplateDir, "test", "cart.test.js"),
    "import { expect, it } from 'vitest'; it('ok', () => expect(1).toBe(1));\n"
  );

  const importRes = await app.inject({
    method: "POST",
    url: "/api/admin/repositories/import",
    headers: { Authorization: `Bearer ${adminToken}` },
    payload: { sourceType: "LOCAL_TEMPLATE", templateSlug: tempTemplateSlug },
  });
  assert.equal(importRes.statusCode, 201);
  const imported = importRes.json() as {
    repositoryVersionId: string;
    assessmentId: string;
    testCount: number;
    validationStatus: string;
    assessmentStatus: string;
  };
  createdCustomAssessmentId = imported.assessmentId;
  createdCustomRepoId = imported.repositoryVersionId;
  assert.equal(imported.testCount, 2);
  assert.equal(imported.validationStatus, "PENDING");
  assert.equal(imported.assessmentStatus, "DRAFT");

  // Publishing before validation fails with 400 VALIDATION_REQUIRED
  const prematurePublish = await app.inject({
    method: "PATCH",
    url: `/api/admin/assessments/${imported.assessmentId}/status`,
    headers: { Authorization: `Bearer ${adminToken}` },
    payload: { status: "PUBLISHED" },
  });
  assert.equal(prematurePublish.statusCode, 400);
  assert.equal(
    (prematurePublish.json() as { error: { code: string } }).error.code,
    "VALIDATION_REQUIRED"
  );

  // Trigger clean validation queues ADMIN_VALIDATION run
  const validateRes = await app.inject({
    method: "POST",
    url: `/api/admin/assessments/${imported.assessmentId}/validate`,
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(validateRes.statusCode, 202);

  // Simulate worker marking VALIDATED, then publish + archive cleanly
  await prisma.repositoryVersion.update({
    where: { id: imported.repositoryVersionId },
    data: { validationStatus: "VALIDATED" },
  });
  const publishOk = await app.inject({
    method: "PATCH",
    url: `/api/admin/assessments/${imported.assessmentId}/status`,
    headers: { Authorization: `Bearer ${adminToken}` },
    payload: { status: "PUBLISHED" },
  });
  assert.equal(publishOk.statusCode, 200);
  assert.equal(
    (publishOk.json() as { assessment: { status: string } }).assessment.status,
    "PUBLISHED"
  );

  // 5. NFR-COST-01: 2 MB diff limit (413) & 100 custom file limit (400)
  const startRes = await app.inject({
    method: "POST",
    url: `/api/assessments/${seeded.assessmentId}/sessions`,
    headers: { Authorization: `Bearer ${candToken}` },
  });
  assert.equal(startRes.statusCode, 201);
  const { sessionId } = startRes.json() as { sessionId: string };

  const tooBigBody = "x".repeat(2 * 1024 * 1024 + 512);
  const oversizedRes = await app.inject({
    method: "PATCH",
    url: `/api/sessions/${sessionId}/workspace`,
    headers: { Authorization: `Bearer ${candToken}` },
    payload: {
      expectedRevision: 1,
      upserts: { "backend/big.js": tooBigBody },
    },
  });
  assert.equal(oversizedRes.statusCode, 413);
  assert.equal(
    (oversizedRes.json() as { error: { code: string } }).error.code,
    "WORKSPACE_DIFF_TOO_LARGE"
  );

  const manyFiles: Record<string, string> = {};
  for (let i = 0; i < 101; i++) {
    manyFiles[`backend/f${i}.js`] = `export const x${i} = ${i};`;
  }
  const tooManyRes = await app.inject({
    method: "PATCH",
    url: `/api/sessions/${sessionId}/workspace`,
    headers: { Authorization: `Bearer ${candToken}` },
    payload: { expectedRevision: 1, upserts: manyFiles },
  });
  assert.equal(tooManyRes.statusCode, 400);
  assert.equal(
    (tooManyRes.json() as { error: { code: string } }).error.code,
    "TOO_MANY_MODIFIED_FILES"
  );

  // 6. NFR-REL-01: Concurrent Double-Submit CAS Race Protection
  const [sub1, sub2] = await Promise.all([
    app.inject({
      method: "POST",
      url: `/api/sessions/${sessionId}/submit`,
      headers: { Authorization: `Bearer ${candToken}` },
    }),
    app.inject({
      method: "POST",
      url: `/api/sessions/${sessionId}/submit`,
      headers: { Authorization: `Bearer ${candToken}` },
    }),
  ]);
  assert.ok([202, 409].includes(sub1.statusCode));
  assert.ok([202, 409].includes(sub2.statusCode));
  assert.ok(sub1.statusCode === 202 || sub2.statusCode === 202);

  const finalRunsCount = await prisma.evaluationRun.count({
    where: { sessionId, evalType: "FINAL_SUBMISSION" },
  });
  assert.equal(finalRunsCount, 1);

  // 7. NFR-SEC-01: Auth rate limiter returns 429 RATE_LIMITED cleanly
  for (let i = 0; i < 3; i++) {
    const r = await strictRateApp.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: candEmail, password: "WrongPassword1!" },
    });
    assert.equal(r.statusCode, 401);
  }
  const blockedRate = await strictRateApp.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: candEmail, password: "WrongPassword1!" },
  });
  assert.equal(blockedRate.statusCode, 429);
  assert.equal(
    (blockedRate.json() as { error: { code: string } }).error.code,
    "RATE_LIMITED"
  );
  assert.ok(blockedRate.headers["retry-after"]);

  // 8. NFR-OBS-01: Admin overview telemetry succeeds for ADMIN & stays revoked if demoted
  const overviewRes = await app.inject({
    method: "GET",
    url: "/api/admin/overview",
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(overviewRes.statusCode, 200);
  const ov = overviewRes.json() as {
    stats: { totalUsers: number; totalRuns: number };
    assessments: Array<{ slug: string }>;
    users: Array<{ id: string; email: string; role: string }>;
  };
  assert.ok(ov.stats.totalUsers >= 2);
  assert.ok(ov.stats.totalRuns >= 1);
  assert.ok(ov.assessments.some((a) => a.slug === tempTemplateSlug));
  assert.ok(ov.users.some((u) => u.email === candEmail));

  // 9. Approach A: Allowlist helper, in-app role management, and self-demotion guard
  assert.equal(
    isAllowlistedAdminEmail("TeamUs885@gmail.com", " other@x.com , teamus885@gmail.com "),
    true
  );
  assert.equal(isAllowlistedAdminEmail("stranger@x.com", "teamus885@gmail.com"), false);

  const candRecord = ov.users.find((u) => u.email === candEmail);
  const adminRecord = ov.users.find((u) => u.email === adminEmail);
  assert.ok(candRecord && adminRecord);

  // Admin can promote & demote another user via UI API
  const promoRes = await app.inject({
    method: "PATCH",
    url: `/api/admin/users/${candRecord.id}/role`,
    headers: { Authorization: `Bearer ${adminToken}` },
    payload: { role: "ADMIN" },
  });
  assert.equal(promoRes.statusCode, 200);
  assert.equal((promoRes.json() as { user: { role: string } }).user.role, "ADMIN");

  // Self-demotion blocked
  const selfDemote = await app.inject({
    method: "PATCH",
    url: `/api/admin/users/${adminRecord.id}/role`,
    headers: { Authorization: `Bearer ${adminToken}` },
    payload: { role: "CANDIDATE" },
  });
  assert.equal(selfDemote.statusCode, 400);
  assert.equal(
    (selfDemote.json() as { error: { code: string } }).error.code,
    "CANNOT_SELF_DEMOTE"
  );

  // Revoke promoted candidate cleanly
  const demoteRes = await app.inject({
    method: "PATCH",
    url: `/api/admin/users/${candRecord.id}/role`,
    headers: { Authorization: `Bearer ${adminToken}` },
    payload: { role: "CANDIDATE" },
  });
  assert.equal(demoteRes.statusCode, 200);

  // Candidate cannot call role API (403)
  const candRoleAttempt = await app.inject({
    method: "PATCH",
    url: `/api/admin/users/${adminRecord.id}/role`,
    headers: { Authorization: `Bearer ${candToken}` },
    payload: { role: "CANDIDATE" },
  });
  assert.equal(candRoleAttempt.statusCode, 403);

  // Immediate DB role revocation invalidates even an unexpired ADMIN JWT
  await prisma.user.update({
    where: { email: adminEmail },
    data: { role: "CANDIDATE" },
  });
  const demotedAdminRes = await app.inject({
    method: "GET",
    url: "/api/admin/overview",
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(demotedAdminRes.statusCode, 403);

  // 10. Direct GitHub URL schema works without manual commitSha & auto-synthesizes manifest from package.json
  const parsedGh = AdminImportRepositorySchema.parse({
    sourceType: "GIT",
    gitUrl: "https://github.com/udaysaini95/sample-cart-repo",
  });
  assert.equal(parsedGh.sourceType, "GIT");
  assert.equal(parsedGh.commitSha, undefined);

  const synthRepoDir = path.join(MONOREPO_ROOT, "templates", `test-synth-${suffix}`);
  try {
    await fs.mkdir(path.join(synthRepoDir, "backend"), { recursive: true });
    await fs.mkdir(path.join(synthRepoDir, "test"), { recursive: true });
    await fs.writeFile(
      path.join(synthRepoDir, "package.json"),
      JSON.stringify({
        name: "express-cart-challenge",
        dependencies: { express: "^4.21.0" },
        scripts: { test: "vitest run" },
      })
    );
    await fs.writeFile(
      path.join(synthRepoDir, "test", "cart.test.js"),
      `it("adds item to cart", () => {});\nit("prevents negative quantity", () => {});\n`
    );
    const { manifest, synthesized } = await loadOrSynthesizeManifest(synthRepoDir, {
      gitUrl: "https://github.com/udaysaini95/express-cart-challenge",
    });
    assert.equal(synthesized, true);
    assert.equal(manifest.slug, "express-cart-challenge");
    assert.equal(manifest.testCases.length, 2);
    assert.ok(manifest.stackTags.includes("Express"));
  } finally {
    await fs.rm(synthRepoDir, { recursive: true, force: true }).catch(() => {});
  }

  // Confirm unused import helper variable referenced
  assert.ok(crypto.randomUUID());
});
