import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { toNotificationBullJobId } from "@buildgrid/shared";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { notificationQueue } from "../src/lib/queues.js";
import { redis } from "../src/lib/redis.js";
import { updateAssessmentStatus } from "../src/modules/admin/admin.service.js";
import {
  cleanupEmailArtifacts,
  registerVerifiedTestUser,
} from "./helpers/authTestHelper.js";

test("Notifications E2E: welcome outbox on register, preferences CRUD, one-click unsubscribe, webhook HMAC suppression, and first-publish broadcast", async (t) => {
  const capturedOtps = new Map<string, string>();
  const app = await buildApp({
    onOtpIssued: ({ email, code }) => {
      capturedOtps.set(email, code);
    },
  });
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const email1 = `notify1-${suffix}@buildgrid.dev`;
  const email2 = `notify2-${suffix}@buildgrid.dev`;
  const originalWebhookSecret = process.env.EMAIL_WEBHOOK_SECRET;

  let createdRepoVersionId: string | null = null;
  let createdAssessmentId: string | null = null;
  const createdUserIds: string[] = [];

  t.after(async () => {
    if (originalWebhookSecret === undefined) {
      delete process.env.EMAIL_WEBHOOK_SECRET;
    } else {
      process.env.EMAIL_WEBHOOK_SECRET = originalWebhookSecret;
    }

    if (createdAssessmentId) {
      await notificationQueue
        .getJob(toNotificationBullJobId(`broadcast:${createdAssessmentId}`))
        .then((j) => j?.remove())
        .catch(() => {});
      await prisma.emailDelivery.deleteMany({
        where: { idempotencyKey: { startsWith: `new-assessment:${createdAssessmentId}:` } },
      });
      await prisma.assessment.deleteMany({ where: { id: createdAssessmentId } });
    }
    if (createdRepoVersionId) {
      await prisma.repositoryVersion.deleteMany({ where: { id: createdRepoVersionId } });
    }

    for (const userId of createdUserIds) {
      await notificationQueue
        .getJob(toNotificationBullJobId(`welcome:${userId}`))
        .then((j) => j?.remove())
        .catch(() => {});
    }

    if (createdUserIds.length > 0) {
      await prisma.emailDelivery.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.userEmailPreference.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await cleanupEmailArtifacts([email1, email2]);

    await app.close();
    await notificationQueue.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  // 1. Completing OTP verification creates UserEmailPreference + PENDING Welcome + OTP outbox rows
  const body1 = await registerVerifiedTestUser(app, capturedOtps, {
    email: email1,
    password: "StrongPassword123!",
    displayName: "Notify One",
  });
  createdUserIds.push(body1.user.id);

  const otpOutbox = await prisma.emailDelivery.findFirst({
    where: { recipientEmail: email1, type: "EMAIL_OTP" },
  });
  assert.ok(otpOutbox, "Expected EMAIL_OTP outbox row on signup");
  assert.equal(otpOutbox.userId, null);

  const body2 = await registerVerifiedTestUser(app, capturedOtps, {
    email: email2,
    password: "StrongPassword123!",
    displayName: "Notify Two",
  });
  createdUserIds.push(body2.user.id);

  const pref1 = await prisma.userEmailPreference.findUnique({
    where: { userId: body1.user.id },
  });
  assert.ok(pref1, "Expected UserEmailPreference on register");
  assert.equal(pref1.newAssessmentEmails, true);
  assert.ok(pref1.unsubscribeToken.length >= 16);

  const welcomeRow = await prisma.emailDelivery.findUnique({
    where: { idempotencyKey: `welcome:${body1.user.id}` },
  });
  assert.ok(welcomeRow, "Expected WELCOME outbox row on register");
  assert.equal(welcomeRow.type, "WELCOME");
  assert.equal(welcomeRow.status, "PENDING");
  assert.equal(welcomeRow.recipientEmail, email1);

  // 2. Notification preferences GET/PATCH
  const unauthPrefRes = await app.inject({
    method: "GET",
    url: "/api/notifications/preferences",
  });
  assert.equal(unauthPrefRes.statusCode, 401);

  const getPrefRes = await app.inject({
    method: "GET",
    url: "/api/notifications/preferences",
    headers: { Authorization: `Bearer ${body1.accessToken}` },
  });
  assert.equal(getPrefRes.statusCode, 200);
  const getPrefJson = getPrefRes.json() as {
    preferences: { newAssessmentEmails: boolean; emailSuppressed: boolean };
  };
  assert.equal(getPrefJson.preferences.newAssessmentEmails, true);
  assert.equal(getPrefJson.preferences.emailSuppressed, false);

  const patchOffRes = await app.inject({
    method: "PATCH",
    url: "/api/notifications/preferences",
    headers: { Authorization: `Bearer ${body1.accessToken}` },
    payload: { newAssessmentEmails: false },
  });
  assert.equal(patchOffRes.statusCode, 200);
  assert.equal(
    (patchOffRes.json() as { preferences: { newAssessmentEmails: boolean } }).preferences
      .newAssessmentEmails,
    false
  );

  // Toggle back on so we can test one-click unsubscribe next
  const patchOnRes = await app.inject({
    method: "PATCH",
    url: "/api/notifications/preferences",
    headers: { Authorization: `Bearer ${body1.accessToken}` },
    payload: { newAssessmentEmails: true },
  });
  assert.equal(patchOnRes.statusCode, 200);
  assert.equal(
    (patchOnRes.json() as { preferences: { newAssessmentEmails: boolean } }).preferences
      .newAssessmentEmails,
    true
  );

  // 3. One-click unsubscribe (RFC 8058 POST + browser GET)
  const postUnsub = await app.inject({
    method: "POST",
    url: `/api/notifications/unsubscribe?token=${encodeURIComponent(pref1.unsubscribeToken)}`,
    headers: { "content-type": "application/x-www-form-urlencoded" },
    payload: "List-Unsubscribe=One-Click",
  });
  assert.equal(postUnsub.statusCode, 200, postUnsub.body);
  assert.deepEqual(postUnsub.json(), { ok: true, unsubscribed: true });

  const afterUnsub = await prisma.userEmailPreference.findUnique({
    where: { userId: body1.user.id },
  });
  assert.equal(afterUnsub?.newAssessmentEmails, false);

  const getUnsubHtml = await app.inject({
    method: "GET",
    url: `/api/notifications/unsubscribe?token=${encodeURIComponent(pref1.unsubscribeToken)}`,
  });
  assert.equal(getUnsubHtml.statusCode, 200);
  assert.match(getUnsubHtml.headers["content-type"] ?? "", /text\/html/);
  assert.match(getUnsubHtml.body, /Unsubscribed from assessment alerts/);

  const badUnsub = await app.inject({
    method: "POST",
    url: "/api/notifications/unsubscribe?token=does-not-exist-token-xyz",
  });
  assert.equal(badUnsub.statusCode, 404);

  // 4. Signed webhook HMAC verification & suppression
  const directSecret = `direct-secret-${suffix}`;
  process.env.EMAIL_WEBHOOK_SECRET = directSecret;

  const bounceBody = JSON.stringify({
    type: "email.bounced",
    data: { to: [`Notify One <${email1}>`], email_id: `msg-${suffix}` },
  });

  const rejectedWebhook = await app.inject({
    method: "POST",
    url: "/api/webhooks/email",
    headers: {
      "content-type": "application/json",
      "x-buildgrid-signature": "0000000000000000",
    },
    payload: bounceBody,
  });
  assert.equal(rejectedWebhook.statusCode, 401);

  const validHexSig = crypto
    .createHmac("sha256", directSecret)
    .update(Buffer.from(bounceBody, "utf8"))
    .digest("hex");

  const acceptedWebhook = await app.inject({
    method: "POST",
    url: "/api/webhooks/email",
    headers: {
      "content-type": "application/json",
      "x-buildgrid-signature": validHexSig,
    },
    payload: bounceBody,
  });
  assert.equal(acceptedWebhook.statusCode, 200, acceptedWebhook.body);

  const suppression1 = await prisma.emailSuppression.findUnique({ where: { email: email1 } });
  assert.equal(suppression1?.reason, "HARD_BOUNCE");

  const prefAfterBounce = await app.inject({
    method: "GET",
    url: "/api/notifications/preferences",
    headers: { Authorization: `Bearer ${body1.accessToken}` },
  });
  assert.equal(prefAfterBounce.statusCode, 200);
  const bouncePrefJson = prefAfterBounce.json() as {
    preferences: { emailSuppressed: boolean; suppressionReason: string | null };
  };
  assert.equal(bouncePrefJson.preferences.emailSuppressed, true);
  assert.equal(bouncePrefJson.preferences.suppressionReason, "HARD_BOUNCE");

  // Also test Svix-style signature for spam complaint
  const svixKeyBytes = crypto.randomBytes(32);
  process.env.EMAIL_WEBHOOK_SECRET = `whsec_${svixKeyBytes.toString("base64")}`;
  const svixId = `msg_${suffix}`;
  const svixTimestamp = String(Math.floor(Date.now() / 1000));
  const complaintBody = JSON.stringify({
    type: "email.complained",
    data: { to: [email2] },
  });
  const svixSigB64 = crypto
    .createHmac("sha256", svixKeyBytes)
    .update(`${svixId}.${svixTimestamp}.${complaintBody}`)
    .digest("base64");

  const svixRes = await app.inject({
    method: "POST",
    url: "/api/webhooks/email",
    headers: {
      "content-type": "application/json",
      "svix-id": svixId,
      "svix-timestamp": svixTimestamp,
      "svix-signature": `v1,${svixSigB64}`,
    },
    payload: complaintBody,
  });
  assert.equal(svixRes.statusCode, 200, svixRes.body);
  const suppression2 = await prisma.emailSuppression.findUnique({ where: { email: email2 } });
  assert.equal(suppression2?.reason, "SPAM_COMPLAINT");
  const pref2AfterComplaint = await prisma.userEmailPreference.findUnique({
    where: { userId: body2.user.id },
  });
  assert.equal(pref2AfterComplaint?.newAssessmentEmails, false);

  // 5. Assessment first-publish enqueues broadcast once; archive + re-publish does NOT re-trigger
  const repoVersion = await prisma.repositoryVersion.create({
    data: {
      slug: `notify-test-repo-${suffix}`,
      title: "Notifications Test Repo",
      description: "Throwaway validated repo for testing first-publish fan-out",
      difficulty: "EASY",
      stackTags: ["Node.js", "PostgreSQL"],
      commitSha: "0000000000000000000000000000000000000000",
      baseImageRef: "buildgrid-sandbox-node:latest",
      templateDir: "templates/moviedb",
      testCommand: "npm test",
      validationStatus: "VALIDATED",
    },
  });
  createdRepoVersionId = repoVersion.id;

  const assessment = await prisma.assessment.create({
    data: {
      repositoryVersionId: repoVersion.id,
      status: "DRAFT",
      publishedAt: null,
    },
  });
  createdAssessmentId = assessment.id;

  const pub1 = await updateAssessmentStatus(assessment.id, "PUBLISHED");
  assert.equal(pub1.assessment.status, "PUBLISHED");
  assert.ok(pub1.assessment.publishedAt);
  const firstPublishedAt = pub1.assessment.publishedAt.toISOString();

  const queuedBroadcastJob = await notificationQueue.getJob(
    toNotificationBullJobId(`broadcast:${assessment.id}`)
  );
  assert.ok(queuedBroadcastJob, "Expected broadcast fan-out job on first publish");
  assert.deepEqual(queuedBroadcastJob.data, {
    kind: "FANOUT_NEW_ASSESSMENT",
    assessmentId: assessment.id,
  });

  // Remove the job, archive, and re-publish — should NOT re-enqueue because publishedAt is already set
  await queuedBroadcastJob.remove();
  await updateAssessmentStatus(assessment.id, "ARCHIVED");
  const pub2 = await updateAssessmentStatus(assessment.id, "PUBLISHED");
  assert.equal(pub2.assessment.publishedAt?.toISOString(), firstPublishedAt);

  const reQueuedJob = await notificationQueue.getJob(
    toNotificationBullJobId(`broadcast:${assessment.id}`)
  );
  assert.equal(reQueuedJob, undefined);
});
