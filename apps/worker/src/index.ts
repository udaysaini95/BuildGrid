import { createAutoSubmitWorker } from "./autoSubmit.worker.js";
import { prisma, redisConnection, redisPublisher } from "./clients.js";
import { workerEnv } from "./env.js";
import { createEvaluationWorker } from "./eval.worker.js";
import { createNotificationWorker } from "./notification.worker.js";
import { startNotificationOutboxSweeper } from "./outboxSweeper.js";
import { startContainerReaper } from "./reaper.js";

async function start() {
  const evalWorker = createEvaluationWorker();
  const autoSubmitWorker = createAutoSubmitWorker();
  const { worker: notificationWorker, queue: notificationQueue } = createNotificationWorker();
  const stopReaper = startContainerReaper();
  const stopOutboxSweeper = startNotificationOutboxSweeper(notificationQueue);

  evalWorker.on("failed", (job, err) => {
    console.error(`[eval-worker] Job ${job?.id} failed:`, err.message);
  });
  autoSubmitWorker.on("failed", (job, err) => {
    console.error(`[autosubmit-worker] Job ${job?.id} failed:`, err.message);
  });
  notificationWorker.on("failed", (job, err) => {
    console.error(`[notification-worker] Job ${job?.id} failed:`, err.message);
  });

  console.log(
    `BuildGrid Worker running (evalConcurrency=${workerEnv.WORKER_CONCURRENCY}, emailProvider=${workerEnv.EMAIL_PROVIDER})`
  );

  const shutdown = async (signal: string) => {
    console.log(`[worker] Shutting down (${signal})...`);
    stopReaper();
    stopOutboxSweeper();
    await evalWorker.close();
    await autoSubmitWorker.close();
    await notificationWorker.close();
    await notificationQueue.close();
    await prisma.$disconnect();
    redisConnection.disconnect();
    redisPublisher.disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void start();
