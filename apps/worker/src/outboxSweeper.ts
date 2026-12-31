import {
  NOTIFICATION_QUEUE_NAME,
  OTP_EXPIRY_SECONDS,
  type NotificationJobPayload,
  toNotificationBullJobId,
} from "@buildgrid/shared";
import { Queue } from "bullmq";
import { prisma, redisConnection } from "./clients.js";

const SWEEP_AGE_MS = 30_000;
const SWEEP_BATCH_SIZE = 100;

export async function sweepPendingEmailOutbox(
  queue?: Queue<NotificationJobPayload>,
  minAgeMs = SWEEP_AGE_MS
): Promise<number> {
  const cutoff = new Date(Date.now() - minAgeMs);
  const otpValidCutoff = new Date(Date.now() - OTP_EXPIRY_SECONDS * 1000);

  // Never dispatch already-expired OTP emails stuck in outbox
  await prisma.emailDelivery.updateMany({
    where: {
      type: "EMAIL_OTP",
      status: "PENDING",
      createdAt: { lt: otpValidCutoff },
    },
    data: {
      status: "FAILED",
      lastError: "OTP expired before delivery",
    },
  });

  const rows = await prisma.emailDelivery.findMany({
    where: {
      status: "PENDING",
      createdAt: { lte: cutoff },
    },
    orderBy: { createdAt: "asc" },
    take: SWEEP_BATCH_SIZE,
    select: {
      id: true,
      idempotencyKey: true,
      type: true,
    },
  });

  if (rows.length === 0) return 0;

  const targetQueue =
    queue ??
    new Queue<NotificationJobPayload>(NOTIFICATION_QUEUE_NAME, {
      connection: redisConnection,
    });

  try {
    await targetQueue.addBulk(
      rows.map((row) => ({
        name: "send-email",
        data: { kind: "SEND_EMAIL", deliveryId: row.id },
        opts: {
          jobId: toNotificationBullJobId(row.idempotencyKey),
          priority: row.type === "WELCOME" || row.type === "EMAIL_OTP" ? 1 : 10,
          attempts: 5,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: 500,
          removeOnFail: 500,
        },
      }))
    );
    return rows.length;
  } finally {
    if (!queue) {
      await targetQueue.close();
    }
  }
}

export function startNotificationOutboxSweeper(
  queue: Queue<NotificationJobPayload>,
  intervalMs = 30_000
): () => void {
  const timer = setInterval(() => {
    void sweepPendingEmailOutbox(queue)
      .then((count) => {
        if (count > 0) {
          console.log(`[outbox-sweeper] Recovered ${count} pending email delivery job(s)`);
        }
      })
      .catch((err) => {
        console.warn(
          "[outbox-sweeper] Sweep failed:",
          err instanceof Error ? err.message : err
        );
      });
  }, intervalMs);

  return () => clearInterval(timer);
}
