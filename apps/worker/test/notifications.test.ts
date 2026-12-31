import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import {
  NOTIFICATION_QUEUE_NAME,
  type NotificationJobPayload,
  toNotificationBullJobId,
} from "@buildgrid/shared";
import { Queue } from "bullmq";
import { prisma, redisConnection, redisPublisher } from "../src/clients.js";
import {
  type EmailProvider,
  type OutboundEmailMessage,
  PermanentEmailError,
  TransientEmailError,
} from "../src/email/providers.js";
import { createNotificationWorker } from "../src/notification.worker.js";
import { sweepPendingEmailOutbox } from "../src/outboxSweeper.js";

async function waitForCondition(
  check: () => Promise<boolean>,
  timeoutMs = 15_000,
  stepMs = 100
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for notification condition`);
}

test("Notification Worker: priority send, idempotent claim, fan-out filtering, dead-letter, daily quota reschedule, and sweeper", async (t) => {
  const setupQueue = new Queue<NotificationJobPayload>(NOTIFICATION_QUEUE_NAME, {
    connection: redisConnection,
  });
  await setupQueue.drain(true);

  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const sentMessages: OutboundEmailMessage[] = [];
  let behaviorByRecipient = new Map<string, "ok" | "permanent" | "daily_quota">();

  const memoryProvider: EmailProvider = {
    name: "memory-test",
    async send(message) {
      const mode = behaviorByRecipient.get(message.to) ?? "ok";
      if (mode === "permanent") {
        throw new PermanentEmailError(`550 Mailbox does not exist for ${message.to}`);
      }
      if (mode === "daily_quota") {
        throw new TransientEmailError("429 daily_quota reached", true);
      }
      sentMessages.push(message);
      return { messageId: `mem-${sentMessages.length}-${message.idempotencyKey}` };
    },
  };

  const { worker, queue } = createNotificationWorker({ emailProvider: memoryProvider });

  const emailWelcome = `wk-welcome-${suffix}@buildgrid.dev`;
  const emailOtp = `wk-otp-${suffix}@buildgrid.dev`;
  const emailOtpExpired = `wk-otp-exp-${suffix}@buildgrid.dev`;
  const emailOptIn = `wk-optin-${suffix}@buildgrid.dev`;
  const emailOptOut = `wk-optout-${suffix}@buildgrid.dev`;
  const emailSuppressed = `wk-suppressed-${suffix}@buildgrid.dev`;
  const emailSuspended = `wk-suspended-${suffix}@buildgrid.dev`;
  const emailPermFail = `wk-permfail-${suffix}@buildgrid.dev`;
  const emailQuota = `wk-quota-${suffix}@buildgrid.dev`;
  const emailSweeper = `wk-sweeper-${suffix}@buildgrid.dev`;
  const allTestEmails = [
    emailWelcome,
    emailOtp,
    emailOtpExpired,
    emailOptIn,
    emailOptOut,
    emailSuppressed,
    emailSuspended,
    emailPermFail,
    emailQuota,
    emailSweeper,
  ];

  let createdAssessmentId: string | null = null;
  let createdRepoVersionId: string | null = null;
  const createdUserIds: string[] = [];

  t.after(async () => {
    await worker.close();
    await queue.drain(true);

    if (createdAssessmentId) {
      await queue
        .getJob(toNotificationBullJobId(`broadcast:${createdAssessmentId}`))
        .then((j) => j?.remove())
        .catch(() => {});
      for (const uid of createdUserIds) {
        await queue
          .getJob(toNotificationBullJobId(`new-assessment:${createdAssessmentId}:${uid}`))
          .then((j) => j?.remove())
          .catch(() => {});
      }
      await prisma.emailDelivery.deleteMany({
        where: { idempotencyKey: { startsWith: `new-assessment:${createdAssessmentId}:` } },
      });
      await prisma.assessment.deleteMany({ where: { id: createdAssessmentId } });
    }
    if (createdRepoVersionId) {
      await prisma.repositoryVersion.deleteMany({ where: { id: createdRepoVersionId } });
    }

    for (const key of [
      toNotificationBullJobId(`welcome:${createdUserIds[0] ?? ""}`),
      `otp_${suffix}`,
      `otp_exp_${suffix}`,
      `permfail_${suffix}`,
      `quota_${suffix}`,
      `sweeper_${suffix}`,
    ]) {
      await queue.getJob(key).then((j) => j?.remove()).catch(() => {});
    }

    if (createdUserIds.length > 0) {
      await prisma.emailDelivery.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.userEmailPreference.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.emailDelivery.deleteMany({ where: { recipientEmail: { in: allTestEmails } } });
    await prisma.emailSuppression.deleteMany({ where: { email: { in: allTestEmails } } });

    await setupQueue.close();
    await queue.close();
    await prisma.$disconnect();
    redisConnection.disconnect();
    redisPublisher.disconnect();
  });

  const makeUser = async (params: {
    email: string;
    displayName: string;
    status?: "ACTIVE" | "SUSPENDED";
    newAssessmentEmails?: boolean;
  }) => {
    const user = await prisma.user.create({
      data: {
        email: params.email,
        role: "CANDIDATE",
        status: params.status ?? "ACTIVE",
        profile: {
          create: {
            displayName: params.displayName,
            handle: `wk-${crypto.randomBytes(4).toString("hex")}`,
          },
        },
        emailPreference: {
          create: {
            newAssessmentEmails: params.newAssessmentEmails ?? true,
            unsubscribeToken: crypto.randomBytes(18).toString("base64url"),
          },
        },
      },
    });
    createdUserIds.push(user.id);
    return user;
  };

  // 1. Welcome email send & atomic claim prevents duplicate send on replay
  const uWelcome = await makeUser({ email: emailWelcome, displayName: "Welcome Candidate" });
  const welcomeDelivery = await prisma.emailDelivery.create({
    data: {
      userId: uWelcome.id,
      type: "WELCOME",
      templateKey: "welcome-v1",
      recipientEmail: emailWelcome,
      subject: "Welcome to BuildGrid, Welcome Candidate",
      payloadJson: { displayName: "Welcome Candidate", handle: "welcome-candidate" },
      idempotencyKey: `welcome:${uWelcome.id}`,
      status: "PENDING",
      providerName: "memory-test",
    },
  });

  await queue.add(
    "send-email",
    { kind: "SEND_EMAIL", deliveryId: welcomeDelivery.id },
    { jobId: toNotificationBullJobId(welcomeDelivery.idempotencyKey), priority: 1 }
  );

  await waitForCondition(async () => {
    const row = await prisma.emailDelivery.findUnique({ where: { id: welcomeDelivery.id } });
    return row?.status === "SENT";
  });

  const sentWelcome = sentMessages.filter((m) => m.to === emailWelcome);
  assert.equal(sentWelcome.length, 1);
  assert.match(sentWelcome[0]!.html, /Welcome to BuildGrid/);
  assert.match(sentWelcome[0]!.html, /\/assessments/);

  // Re-dispatching another SEND_EMAIL for the already-SENT deliveryId must no-op at atomic claim
  await queue.add(
    "send-email",
    { kind: "SEND_EMAIL", deliveryId: welcomeDelivery.id },
    { jobId: `replay-${welcomeDelivery.id}`, priority: 1 }
  );
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(sentMessages.filter((m) => m.to === emailWelcome).length, 1);

  // 2. Fan-out filters: sends to ACTIVE opted-in users only; skips opted-out, suppressed, and SUSPENDED
  const uOptIn = await makeUser({
    email: emailOptIn,
    displayName: "Opted In",
    newAssessmentEmails: true,
  });
  const uOptOut = await makeUser({
    email: emailOptOut,
    displayName: "Opted Out",
    newAssessmentEmails: false,
  });
  const uSuppressed = await makeUser({
    email: emailSuppressed,
    displayName: "Suppressed User",
    newAssessmentEmails: true,
  });
  const uSuspended = await makeUser({
    email: emailSuspended,
    displayName: "Suspended User",
    status: "SUSPENDED",
    newAssessmentEmails: true,
  });

  await prisma.emailSuppression.create({
    data: { email: emailSuppressed, reason: "HARD_BOUNCE" },
  });

  const repoVersion = await prisma.repositoryVersion.create({
    data: {
      slug: `worker-notify-repo-${suffix}`,
      title: "Rate Limiter Incident",
      description: "Debug sliding window Redis race conditions under concurrency.",
      difficulty: "MEDIUM",
      stackTags: ["Node.js", "Redis", "Fastify"],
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
      status: "PUBLISHED",
      publishedAt: new Date(),
    },
  });
  createdAssessmentId = assessment.id;

  await queue.add(
    "fanout-new-assessment",
    { kind: "FANOUT_NEW_ASSESSMENT", assessmentId: assessment.id },
    { jobId: toNotificationBullJobId(`broadcast:${assessment.id}`), priority: 5 }
  );

  await waitForCondition(async () => {
    const row = await prisma.emailDelivery.findUnique({
      where: { idempotencyKey: `new-assessment:${assessment.id}:${uOptIn.id}` },
    });
    return row?.status === "SENT";
  });

  const optInMsg = sentMessages.find((m) => m.to === emailOptIn);
  assert.ok(optInMsg, "Expected opted-in user to receive new assessment alert");
  assert.match(optInMsg.subject, /Rate Limiter Incident/);
  assert.ok(optInMsg.unsubscribeUrl?.includes("/api/notifications/unsubscribe?token="));

  const skippedRows = await prisma.emailDelivery.findMany({
    where: {
      userId: { in: [uOptOut.id, uSuppressed.id, uSuspended.id] },
      type: "NEW_ASSESSMENT",
    },
  });
  assert.equal(skippedRows.length, 0);
  assert.equal(sentMessages.some((m) => [emailOptOut, emailSuppressed, emailSuspended].includes(m.to)), false);

  // 3. PermanentEmailError moves delivery directly to DEAD_LETTER without retrying
  const uPerm = await makeUser({ email: emailPermFail, displayName: "Perm Fail" });
  behaviorByRecipient.set(emailPermFail, "permanent");
  const permRow = await prisma.emailDelivery.create({
    data: {
      userId: uPerm.id,
      type: "WELCOME",
      templateKey: "welcome-v1",
      recipientEmail: emailPermFail,
      subject: "Welcome Fail",
      payloadJson: { displayName: "Perm Fail", handle: "permfail" },
      idempotencyKey: `permfail:${suffix}`,
      status: "PENDING",
      providerName: "memory-test",
    },
  });

  await queue.add(
    "send-email",
    { kind: "SEND_EMAIL", deliveryId: permRow.id },
    { jobId: toNotificationBullJobId(permRow.idempotencyKey), attempts: 5 }
  );

  await waitForCondition(async () => {
    const row = await prisma.emailDelivery.findUnique({ where: { id: permRow.id } });
    return row?.status === "DEAD_LETTER";
  });
  const permAfter = await prisma.emailDelivery.findUnique({ where: { id: permRow.id } });
  assert.equal(permAfter?.attemptCount, 1);
  assert.match(permAfter?.lastError ?? "", /550 Mailbox does not exist/);

  // 4. Daily quota TransientEmailError pauses delivery into delayed queue with nextRetryAt tomorrow
  const uQuota = await makeUser({ email: emailQuota, displayName: "Quota User" });
  behaviorByRecipient.set(emailQuota, "daily_quota");
  const quotaRow = await prisma.emailDelivery.create({
    data: {
      userId: uQuota.id,
      type: "WELCOME",
      templateKey: "welcome-v1",
      recipientEmail: emailQuota,
      subject: "Welcome Quota",
      payloadJson: { displayName: "Quota User", handle: "quotauser" },
      idempotencyKey: `quota:${suffix}`,
      status: "PENDING",
      providerName: "memory-test",
    },
  });

  await queue.add(
    "send-email",
    { kind: "SEND_EMAIL", deliveryId: quotaRow.id },
    { jobId: toNotificationBullJobId(quotaRow.idempotencyKey), attempts: 5 }
  );

  await waitForCondition(async () => {
    const row = await prisma.emailDelivery.findUnique({ where: { id: quotaRow.id } });
    return row?.status === "FAILED" && row.nextRetryAt !== null;
  });
  const quotaAfter = await prisma.emailDelivery.findUnique({ where: { id: quotaRow.id } });
  assert.ok(quotaAfter?.nextRetryAt && quotaAfter.nextRetryAt.getTime() > Date.now() + 30_000);

  // 5. Outbox sweeper recovers stranded PENDING EmailDelivery rows older than 30s
  const uSweeper = await makeUser({ email: emailSweeper, displayName: "Sweeper Recovery" });
  const sweeperRow = await prisma.emailDelivery.create({
    data: {
      userId: uSweeper.id,
      type: "WELCOME",
      templateKey: "welcome-v1",
      recipientEmail: emailSweeper,
      subject: "Welcome Sweeper",
      payloadJson: { displayName: "Sweeper Recovery", handle: "sweeper" },
      idempotencyKey: `sweeper:${suffix}`,
      status: "PENDING",
      providerName: "memory-test",
      createdAt: new Date(Date.now() - 60_000),
    },
  });

  const recoveredCount = await sweepPendingEmailOutbox(queue, 30_000);
  assert.ok(recoveredCount >= 1);

  await waitForCondition(async () => {
    const row = await prisma.emailDelivery.findUnique({ where: { id: sweeperRow.id } });
    return row?.status === "SENT";
  });
  assert.equal(sentMessages.filter((m) => m.to === emailSweeper).length, 1);

  // 6. EMAIL_OTP pre-user send renders code, succeeds with userId=null, and redacts plaintext OTP in DB
  const otpRow = await prisma.emailDelivery.create({
    data: {
      userId: null,
      type: "EMAIL_OTP",
      templateKey: "email-otp-v1",
      recipientEmail: emailOtp,
      subject: "482910 is your BuildGrid verification code",
      payloadJson: {
        displayName: "OTP Tester",
        code: "482910",
        expiresMinutes: 10,
      },
      idempotencyKey: `otp:${suffix}`,
      status: "PENDING",
      providerName: "memory-test",
    },
  });

  await queue.add(
    "send-email",
    { kind: "SEND_EMAIL", deliveryId: otpRow.id },
    { jobId: `otp_${suffix}`, priority: 1 }
  );

  await waitForCondition(async () => {
    const row = await prisma.emailDelivery.findUnique({ where: { id: otpRow.id } });
    return row?.status === "SENT";
  });

  const sentOtpMsg = sentMessages.find((m) => m.to === emailOtp);
  assert.ok(sentOtpMsg, "Expected OTP email to be delivered");
  assert.match(sentOtpMsg.html, /482910/);
  assert.match(sentOtpMsg.text, /482910/);

  const otpAfter = await prisma.emailDelivery.findUnique({ where: { id: otpRow.id } });
  const storedOtpPayload = otpAfter?.payloadJson as { code?: string };
  assert.equal(storedOtpPayload?.code, "[REDACTED]");

  // Expired OTP (>10 min old) stranded in PENDING must be marked FAILED by sweeper instead of sent late
  const expiredOtpRow = await prisma.emailDelivery.create({
    data: {
      userId: null,
      type: "EMAIL_OTP",
      templateKey: "email-otp-v1",
      recipientEmail: emailOtpExpired,
      subject: "111222 is your BuildGrid verification code",
      payloadJson: {
        displayName: "Expired OTP",
        code: "111222",
        expiresMinutes: 10,
      },
      idempotencyKey: `otp:exp:${suffix}`,
      status: "PENDING",
      providerName: "memory-test",
      createdAt: new Date(Date.now() - 15 * 60_000),
    },
  });

  await sweepPendingEmailOutbox(queue, 30_000);
  const expiredAfter = await prisma.emailDelivery.findUnique({ where: { id: expiredOtpRow.id } });
  assert.equal(expiredAfter?.status, "FAILED");
  assert.equal(sentMessages.some((m) => m.to === emailOtpExpired), false);
});
