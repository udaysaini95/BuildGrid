import { buildApp } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { autoSubmitQueue, evaluationQueue } from "./lib/queues.js";
import { redis } from "./lib/redis.js";

async function start() {
  const app = await buildApp();

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Shutting down BuildGrid API...");
    await app.close();
    await evaluationQueue.close();
    await autoSubmitQueue.close();
    await prisma.$disconnect();
    redis.disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  try {
    await app.listen({ port: env.API_PORT, host: "0.0.0.0" });
  } catch (err) {
    app.log.error(err, "Failed to start server");
    process.exit(1);
  }
}

void start();
