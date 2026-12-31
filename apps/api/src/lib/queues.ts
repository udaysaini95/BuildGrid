import {
  AUTOSUBMIT_QUEUE_NAME,
  type AutoSubmitJobPayload,
  EVALUATION_QUEUE_NAME,
  type EvalJobPayload,
  NOTIFICATION_QUEUE_NAME,
  type NotificationJobPayload,
} from "@buildgrid/shared";
import { Queue } from "bullmq";
import { redis } from "./redis.js";

export const evaluationQueue = new Queue<EvalJobPayload>(EVALUATION_QUEUE_NAME, {
  connection: redis,
});

export const autoSubmitQueue = new Queue<AutoSubmitJobPayload>(AUTOSUBMIT_QUEUE_NAME, {
  connection: redis,
});

export const notificationQueue = new Queue<NotificationJobPayload>(NOTIFICATION_QUEUE_NAME, {
  connection: redis,
});
