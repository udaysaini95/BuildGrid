import crypto from "node:crypto";
import { toNotificationBullJobId } from "@buildgrid/shared";
import type { Prisma } from "@prisma/client";
import { env } from "../../config/env.js";
import { notificationQueue } from "../../lib/queues.js";

export interface WelcomeOutboxInput {
  userId: string;
  email: string;
  displayName: string;
  handle: string;
}

export interface QueuedDeliveryRef {
  deliveryId: string;
  idempotencyKey: string;
}

export function generateUnsubscribeToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export async function ensureUserEmailPreferenceTx(
  tx: Prisma.TransactionClient,
  userId: string
): Promise<void> {
  await tx.userEmailPreference.upsert({
    where: { userId },
    update: {},
    create: {
      userId,
      newAssessmentEmails: true,
      unsubscribeToken: generateUnsubscribeToken(),
    },
  });
}

/**
 * Writes the UserEmailPreference and EmailDelivery outbox row atomically inside
 * the caller's database transaction so welcome emails are never lost if Redis blips.
 */
export async function queueWelcomeEmailTx(
  tx: Prisma.TransactionClient,
  input: WelcomeOutboxInput
): Promise<QueuedDeliveryRef> {
  await ensureUserEmailPreferenceTx(tx, input.userId);

  const idempotencyKey = `welcome:${input.userId}`;
  const cleanName = input.displayName.trim() || "Developer";
  const delivery = await tx.emailDelivery.upsert({
    where: { idempotencyKey },
    update: {},
    create: {
      userId: input.userId,
      type: "WELCOME",
      templateKey: "welcome-v1",
      recipientEmail: input.email.trim().toLowerCase(),
      subject: `Welcome to BuildGrid, ${cleanName}`,
      payloadJson: {
        displayName: cleanName,
        handle: input.handle,
      },
      idempotencyKey,
      status: "PENDING",
      providerName: env.EMAIL_PROVIDER,
    },
    select: { id: true, idempotencyKey: true },
  });

  return {
    deliveryId: delivery.id,
    idempotencyKey: delivery.idempotencyKey,
  };
}

export interface OtpOutboxInput {
  challengeId: string;
  version: number;
  sentAtMs: number;
  email: string;
  displayName: string;
  code: string;
  expiresMinutes: number;
}

export async function queueOtpEmailTx(
  tx: Prisma.TransactionClient,
  input: OtpOutboxInput
): Promise<QueuedDeliveryRef> {
  const idempotencyKey = `otp:${input.challengeId}:${input.version}:${input.sentAtMs}`;
  const cleanName = input.displayName.trim() || "Developer";
  const delivery = await tx.emailDelivery.upsert({
    where: { idempotencyKey },
    update: {},
    create: {
      userId: null,
      type: "EMAIL_OTP",
      templateKey: "email-otp-v1",
      recipientEmail: input.email.trim().toLowerCase(),
      subject: `${input.code} is your BuildGrid verification code`,
      payloadJson: {
        displayName: cleanName,
        code: input.code,
        expiresMinutes: input.expiresMinutes,
      },
      idempotencyKey,
      status: "PENDING",
      providerName: env.EMAIL_PROVIDER,
    },
    select: { id: true, idempotencyKey: true },
  });

  return {
    deliveryId: delivery.id,
    idempotencyKey: delivery.idempotencyKey,
  };
}

/**
 * Best-effort immediate enqueue after commit. If Redis fails momentarily,
 * the worker's 30s Outbox Sweeper picks up the PENDING EmailDelivery row.
 */
export async function enqueueEmailDeliveryJob(
  ref: QueuedDeliveryRef,
  priority = 1
): Promise<void> {
  try {
    await notificationQueue.add(
      "send-email",
      { kind: "SEND_EMAIL", deliveryId: ref.deliveryId },
      {
        jobId: toNotificationBullJobId(ref.idempotencyKey),
        priority,
        attempts: 5,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: 500,
        removeOnFail: 500,
      }
    );
  } catch (err) {
    console.warn(
      "[email-outbox] Failed immediate enqueue (outbox sweeper will recover):",
      err instanceof Error ? err.message : err
    );
  }
}

export async function enqueueNewAssessmentBroadcast(assessmentId: string): Promise<void> {
  try {
    await notificationQueue.add(
      "fanout-new-assessment",
      { kind: "FANOUT_NEW_ASSESSMENT", assessmentId },
      {
        jobId: toNotificationBullJobId(`broadcast:${assessmentId}`),
        priority: 5,
        attempts: 5,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: 200,
        removeOnFail: 200,
      }
    );
  } catch (err) {
    console.warn(
      "[email-outbox] Failed to enqueue new-assessment broadcast:",
      err instanceof Error ? err.message : err
    );
  }
}
