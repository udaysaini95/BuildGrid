import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "./errors.js";
import { redis } from "./redis.js";

export interface RateLimitOptions {
  scope: string;
  max: number;
  windowSec: number;
  namespace?: string;
}

export function createRateLimiter(options: RateLimitOptions) {
  return async function rateLimitPreHandler(
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    const ns = options.namespace ? `${options.namespace}:` : "";
    const clientIp = request.ip || "unknown";
    const key = `bg:rl:${ns}${options.scope}:${clientIp}`;

    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, options.windowSec);
    }

    const ttl = Math.max(1, await redis.ttl(key));
    const remaining = Math.max(0, options.max - count);

    reply.header("X-RateLimit-Limit", String(options.max));
    reply.header("X-RateLimit-Remaining", String(remaining));
    reply.header("X-RateLimit-Reset", String(ttl));

    if (count > options.max) {
      reply.header("Retry-After", String(ttl));
      throw new AppError(
        429,
        "RATE_LIMITED",
        `Too many requests on ${options.scope}. Please retry in ${ttl}s.`
      );
    }
  };
}
