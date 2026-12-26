import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import Fastify from "fastify";
import { ZodError } from "zod";
import { env } from "./config/env.js";
import { AppError } from "./lib/errors.js";
import { prisma } from "./lib/prisma.js";
import { redis } from "./lib/redis.js";
import { aiTutorRoutes } from "./modules/ai-tutor/aiTutor.routes.js";
import { assessmentsRoutes } from "./modules/assessments/assessments.routes.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { evaluationRoutes } from "./modules/evaluation/evaluation.routes.js";
import { profileRoutes } from "./modules/profile/profile.routes.js";
import { sessionsRoutes } from "./modules/sessions/sessions.routes.js";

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

  app.setErrorHandler((err, _request, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
        },
      });
    }

    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed",
          details: err.flatten(),
        },
      });
    }

    app.log.error(err, "Unhandled API error");
    return reply.status(500).send({
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error",
      },
    });
  });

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

  await app.register(authRoutes);
  await app.register(profileRoutes);
  await app.register(assessmentsRoutes);
  await app.register(sessionsRoutes);
  await app.register(evaluationRoutes);
  await app.register(aiTutorRoutes);

  return app;
}
