import { PrismaClient } from "@prisma/client";
import { Redis } from "ioredis";
import { workerEnv } from "./env.js";

export const prisma = new PrismaClient({
  log: workerEnv.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
});

export const redisConnection = new Redis(workerEnv.REDIS_URL, {
  maxRetriesPerRequest: null,
});

export const redisPublisher = new Redis(workerEnv.REDIS_URL, {
  maxRetriesPerRequest: null,
});
