import crypto from "node:crypto";
import {
  type EmailOtpEmailPayload,
  NOTIFICATION_QUEUE_NAME,
  type NewAssessmentEmailPayload,
  type NotificationJobPayload,
  type WelcomeEmailPayload,
  toNotificationBullJobId,
} from "@buildgrid/shared";
import { DelayedError, type Job, Queue, UnrecoverableError, Worker } from "bullmq";
import { prisma, redisConnection } from "./clients.js";
import {
  type EmailProvider,
  PermanentEmailError,
  TransientEmailError,
  createConfiguredEmailProvider,
} from "./email/providers.js";
import {
  renderNewAssessmentEmail,
  renderOtpEmail,
  renderWelcomeEmail,
} from "./email/templates.js";
import { workerEnv } from "./env.js";

const FANOUT_BATCH_SIZE = 100;

function computeNextUtcMidnightDelayMs(): number {
  const now = new Date();
  const nextMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    1,
    0
  );
  return Math.max(60_000, nextMidnight - now.getTime());
}

export interface NotificationWorkerOptions {
  emailProvider?: EmailProvider;
}

export function createNotificationWorker(
  options: NotificationWorkerOptions = {}
): { worker: Worker<NotificationJobPayload>; queue: Queue<NotificationJobPayload> } {
  const emailProvider = options.emailProvider ?? createConfiguredEmailProvider();
  const queue = new Queue<NotificationJobPayload>(NOTIFICATION_QUEUE_NAME, {
    connection: redisConnection,
  });

  const handleSendEmail = async (
    deliveryId: string,
    job: Job<NotificationJobPayload>,
    token?: string
  ): Promise<void> => {
    // Atomic compare-and-set prevents duplicate sends across concurrent workers or retries
    const claimed = await prisma.emailDelivery.updateMany({
      where: {
        id: deliveryId,
        status: { in: ["PENDING", "FAILED"] },
      },
      data: { status: "PROCESSING" },
    });

    if (claimed.count === 0) {
      return;
    }

    const delivery = await prisma.emailDelivery.findUnique({
      where: { id: deliveryId },
      include: {
        user: {
          include: { emailPreference: true },
        },
      },
    });

    if (!delivery) {
      return;
    }

    const normalizedEmail = delivery.recipientEmail.trim().toLowerCase();
    const suppressed = await prisma.emailSuppression.findUnique({
      where: { email: normalizedEmail },
      select: { reason: true },
    });

    if (suppressed) {
      await prisma.emailDelivery.update({
        where: { id: delivery.id },
        data: {
          status: "SUPPRESSED",
          lastError: `Recipient suppressed (${suppressed.reason})`,
        },
      });
      return;
    }

    if (
      delivery.type === "NEW_ASSESSMENT" &&
      delivery.user?.emailPreference &&
      !delivery.user.emailPreference.newAssessmentEmails
    ) {
      await prisma.emailDelivery.update({
        where: { id: delivery.id },
        data: {
          status: "SUPPRESSED",
          lastError: "User opted out of new assessment emails",
        },
      });
      return;
    }

    let rendered;
    let unsubscribeUrl: string | undefined;

    if (delivery.type === "WELCOME") {
      rendered = renderWelcomeEmail({
        payload: delivery.payloadJson as unknown as WelcomeEmailPayload,
        webUrl: workerEnv.WEB_URL,
      });
    } else if (delivery.type === "EMAIL_OTP") {
      rendered = renderOtpEmail({
        payload: delivery.payloadJson as unknown as EmailOtpEmailPayload,
        webUrl: workerEnv.WEB_URL,
      });
    } else {
      const unsubToken = delivery.user?.emailPreference?.unsubscribeToken;
      unsubscribeUrl = unsubToken
        ? `${workerEnv.API_URL.replace(/\/+$/, "")}/api/notifications/unsubscribe?token=${encodeURIComponent(unsubToken)}`
        : undefined;
      rendered = renderNewAssessmentEmail({
        payload: delivery.payloadJson as unknown as NewAssessmentEmailPayload,
        webUrl: workerEnv.WEB_URL,
        unsubscribeUrl,
      });
    }

    try {
      const sent = await emailProvider.send({
        to: normalizedEmail,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        idempotencyKey: delivery.idempotencyKey,
        unsubscribeUrl,
      });

      const otpPayload =
        delivery.type === "EMAIL_OTP"
          ? (delivery.payloadJson as unknown as EmailOtpEmailPayload)
          : null;

      await prisma.emailDelivery.update({
        where: { id: delivery.id },
        data: {
          status: "SENT",
          providerName: emailProvider.name,
          providerMessageId: sent.messageId,
          attemptCount: { increment: 1 },
          lastError: null,
          nextRetryAt: null,
          sentAt: new Date(),
          ...(otpPayload
            ? {
                payloadJson: {
                  displayName: otpPayload.displayName,
                  expiresMinutes: otpPayload.expiresMinutes,
                  code: "[REDACTED]",
                },
              }
            : {}),
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);

      if (err instanceof PermanentEmailError) {
        await prisma.emailDelivery.update({
          where: { id: delivery.id },
          data: {
            status: "DEAD_LETTER",
            attemptCount: { increment: 1 },
            lastError: message.slice(0, 500),
          },
        });
        throw new UnrecoverableError(message);
      }

      if (err instanceof TransientEmailError && err.isDailyQuota && token) {
        const delayMs = computeNextUtcMidnightDelayMs();
        await prisma.emailDelivery.update({
          where: { id: delivery.id },
          data: {
            status: "FAILED",
            attemptCount: { increment: 1 },
            lastError: message.slice(0, 500),
            nextRetryAt: new Date(Date.now() + delayMs),
          },
        });
        await job.moveToDelayed(Date.now() + delayMs, token);
        throw new DelayedError();
      }

      const nextAttempts = delivery.attemptCount + 1;
      const exhausted = nextAttempts >= delivery.maxAttempts;

      await prisma.emailDelivery.update({
        where: { id: delivery.id },
        data: {
          status: exhausted ? "DEAD_LETTER" : "FAILED",
          attemptCount: { increment: 1 },
          lastError: message.slice(0, 500),
        },
      });

      if (exhausted) {
        throw new UnrecoverableError(message);
      }
      throw err;
    }
  };

  const handleFanoutNewAssessment = async (assessmentId: string): Promise<void> => {
    const assessment = await prisma.assessment.findUnique({
      where: { id: assessmentId },
      include: { repositoryVersion: true },
    });

    if (!assessment || assessment.status !== "PUBLISHED") {
      return;
    }

    const repo = assessment.repositoryVersion;
    const payload: NewAssessmentEmailPayload = {
      assessmentId: assessment.id,
      slug: repo.slug,
      title: repo.title,
      description: repo.description,
      difficulty: repo.difficulty,
      stackTags: repo.stackTags,
    };

    let cursorId: string | undefined;

    while (true) {
      const usersBatch = await prisma.user.findMany({
        where: { status: "ACTIVE" },
        orderBy: { id: "asc" },
        take: FANOUT_BATCH_SIZE,
        ...(cursorId ? { skip: 1, cursor: { id: cursorId } } : {}),
        select: {
          id: true,
          email: true,
          emailPreference: {
            select: {
              newAssessmentEmails: true,
            },
          },
        },
      });

      if (usersBatch.length === 0) {
        break;
      }

      cursorId = usersBatch[usersBatch.length - 1]!.id;

      const missingPrefUserIds = usersBatch
        .filter((u) => !u.emailPreference)
        .map((u) => u.id);

      if (missingPrefUserIds.length > 0) {
        await prisma.userEmailPreference.createMany({
          data: missingPrefUserIds.map((userId) => ({
            userId,
            newAssessmentEmails: true,
            unsubscribeToken: crypto.randomBytes(24).toString("base64url"),
          })),
          skipDuplicates: true,
        });
      }

      const normalizedBatchEmails = usersBatch.map((u) => u.email.trim().toLowerCase());
      const suppressedRows = await prisma.emailSuppression.findMany({
        where: { email: { in: normalizedBatchEmails } },
        select: { email: true },
      });
      const suppressedSet = new Set(suppressedRows.map((s) => s.email));

      const eligibleUsers = usersBatch.filter((u) => {
        const emailLower = u.email.trim().toLowerCase();
        if (suppressedSet.has(emailLower)) return false;
        if (u.emailPreference && !u.emailPreference.newAssessmentEmails) return false;
        return true;
      });

      if (eligibleUsers.length > 0) {
        const candidateKeys = eligibleUsers.map(
          (u) => `new-assessment:${assessment.id}:${u.id}`
        );

        await prisma.emailDelivery.createMany({
          data: eligibleUsers.map((u) => ({
            userId: u.id,
            type: "NEW_ASSESSMENT",
            templateKey: "new-assessment-v1",
            recipientEmail: u.email.trim().toLowerCase(),
            subject: `New Challenge on BuildGrid: ${repo.title}`,
            payloadJson: payload as unknown as object,
            idempotencyKey: `new-assessment:${assessment.id}:${u.id}`,
            status: "PENDING",
            providerName: emailProvider.name,
          })),
          skipDuplicates: true,
        });

        const pendingRows = await prisma.emailDelivery.findMany({
          where: {
            idempotencyKey: { in: candidateKeys },
            status: "PENDING",
          },
          select: { id: true, idempotencyKey: true },
        });

        if (pendingRows.length > 0) {
          // Priority 10 ensures live Welcome emails (priority 1) jump ahead of bulk announcements
          await queue.addBulk(
            pendingRows.map((row) => ({
              name: "send-email",
              data: { kind: "SEND_EMAIL", deliveryId: row.id },
              opts: {
                jobId: toNotificationBullJobId(row.idempotencyKey),
                priority: 10,
                attempts: 5,
                backoff: { type: "exponential", delay: 5000 },
                removeOnComplete: 500,
                removeOnFail: 500,
              },
            }))
          );
        }
      }

      if (usersBatch.length < FANOUT_BATCH_SIZE) {
        break;
      }
    }
  };

  const worker = new Worker<NotificationJobPayload>(
    NOTIFICATION_QUEUE_NAME,
    async (job, token) => {
      if (job.data.kind === "SEND_EMAIL") {
        await handleSendEmail(job.data.deliveryId, job, token);
      } else if (job.data.kind === "FANOUT_NEW_ASSESSMENT") {
        await handleFanoutNewAssessment(job.data.assessmentId);
      }
    },
    {
      connection: redisConnection,
      concurrency: workerEnv.EMAIL_CONCURRENCY,
      limiter: {
        max: workerEnv.EMAIL_RATE_LIMIT_PER_SEC,
        duration: 1000,
      },
    }
  );

  return { worker, queue };
}
