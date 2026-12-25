import Fastify from "fastify";
import cors from "@fastify/cors";
import cookie from "@fastify/cookie";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { redis } from "./lib/redis.js";

export async function buildApp() {
  const app = Fastify({
    logger: {
      level: env.NODE_ENV === "production" ? "info" : "debug",
    },
  });

  await app.register(cors, {
    origin: env.WEB_URL,
    credentials: true,
  });

  await app.register(cookie);

  app.get("/health", async () => {
    return { status: "ok", service: "buildgrid-api", timestamp: new Date().toISOString() };
  });

  app.get("/ready", async (_request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      const vectorExt = await prisma.$queryRaw<Array<{ extname: string }>>`
        SELECT extname FROM pg_extension WHERE extname = 'vector'
      `;
      const pong = await redis.ping();

      if (vectorExt.length === 0 || pong !== "PONG") {
        return reply.status(503).send({
          status: "degraded",
          postgres: true,
          pgvector: vectorExt.length > 0,
          redis: pong === "PONG",
        });
      }

      return {
        status: "ready",
        postgres: true,
        pgvector: true,
        redis: true,
      };
    } catch (err) {
      app.log.error(err, "Readiness check failed");
      return reply.status(503).send({ status: "unavailable" });
    }
  });

  return app;
}
