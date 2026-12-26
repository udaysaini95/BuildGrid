import { buildApp } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { autoSubmitQueue, evaluationQueue } from "./lib/queues.js";
import { redis } from "./lib/redis.js";
import { defaultPreviewOrchestrator } from "./modules/preview/previewManager.js";
import { createPreviewProxyServer } from "./modules/preview/previewProxy.js";

async function start() {
  const app = await buildApp();
  const previewProxy = createPreviewProxyServer(defaultPreviewOrchestrator);
  const stopPreviewReaper = defaultPreviewOrchestrator.startReaper(5000);

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Shutting down BuildGrid API...");
    stopPreviewReaper();
    await defaultPreviewOrchestrator.stopAll();
    previewProxy.close();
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
    await new Promise<void>((resolve, reject) => {
      previewProxy.once("error", reject);
      previewProxy.listen(env.PREVIEW_PORT, "127.0.0.1", () => {
        app.log.info(
          `Isolated Preview Proxy listening on http://127.0.0.1:${env.PREVIEW_PORT}`
        );
        resolve();
      });
    });
  } catch (err) {
    app.log.error(err, "Failed to start server");
    process.exit(1);
  }
}

void start();
