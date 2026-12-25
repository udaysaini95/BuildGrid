import { createAutoSubmitWorker } from "./autoSubmit.worker.js";
import { prisma, redisConnection, redisPublisher } from "./clients.js";
import { workerEnv } from "./env.js";
import { createEvaluationWorker } from "./eval.worker.js";
import { startContainerReaper } from "./reaper.js";

async function start() {
  const evalWorker = createEvaluationWorker();
  const autoSubmitWorker = createAutoSubmitWorker();
  const stopReaper = startContainerReaper();

  evalWorker.on("failed", (job, err) => {
    console.error(`[eval-worker] Job ${job?.id} failed:`, err.message);
  });
  autoSubmitWorker.on("failed", (job, err) => {
    console.error(`[autosubmit-worker] Job ${job?.id} failed:`, err.message);
  });

  console.log(
    `BuildGrid Worker running (concurrency=${workerEnv.WORKER_CONCURRENCY})`
  );

  const shutdown = async (signal: string) => {
    console.log(`[worker] Shutting down (${signal})...`);
    stopReaper();
    await evalWorker.close();
    await autoSubmitWorker.close();
    await prisma.$disconnect();
    redisConnection.disconnect();
    redisPublisher.disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void start();
