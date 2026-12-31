import express from "express";
import { createMemoryCache } from "./cache/memoryCache.js";
import { createHealthRouter } from "./health/healthCheck.js";
import { authenticate } from "./middleware/auth.js";
import { authorize } from "./middleware/authorize.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { createRequestLogger } from "./middleware/logger.js";
import { createRateLimitMiddleware } from "./middleware/rateLimitMiddleware.js";
import { validateCreateOrder } from "./middleware/requestValidator.js";
import { createTimeoutMiddleware } from "./middleware/timeout.js";
import { createFixedWindowLimiter } from "./rateLimiters/fixedWindow.js";
import { CircuitBreaker } from "./resilience/circuitBreaker.js";
import { createSystemClock } from "./utils/clock.js";

export function createGatewayApp({
  clock = createSystemClock(),
  upstreamHandler = null,
  checkDependency = async () => true,
  timeoutMs = 150,
  onLog = null,
  userLimit = 5,
  adminLimit = 20,
  ipLimit = 10,
  loginLimit = 3,
} = {}) {
  const app = express();
  app.use(express.json());

  const cache = createMemoryCache({ defaultTtlMs: 30_000, clock });
  const breaker = new CircuitBreaker({ failureThreshold: 3, resetTimeoutMs: 5000, clock });

  const ipLimiter = createFixedWindowLimiter({ limit: ipLimit, windowMs: 60_000, clock });
  const userLimiter = createFixedWindowLimiter({ limit: userLimit, windowMs: 60_000, clock });
  const profileLimiter = createFixedWindowLimiter({ limit: userLimit, windowMs: 60_000, clock });
  const loginLimiter = createFixedWindowLimiter({ limit: loginLimit, windowMs: 60_000, clock });
  void adminLimit;
  void profileLimiter;
  void loginLimiter;

  const defaultUpstream =
    upstreamHandler ||
    (async ({ path, method, headers }) => ({
      status: 200,
      headers: { "x-upstream-source": "aegis-core" },
      body: { ok: true, method, path, echoedRequestId: headers["x-request-id"] || null },
    }));

  app.use(createRequestLogger({ onLog }));

  app.get("/health", createHealthRouter({ checkDependency }));

  // BUG 1: Missing brute-force rate limiter on login endpoint!
  app.post("/api/auth/login", (req, res) => {
    const { email } = req.body ?? {};
    if (!email) {
      return res.status(400).json({ error: "Email required", code: "VALIDATION_ERROR" });
    }
    return res.status(200).json({ loggedIn: true, email });
  });

  app.get(
    "/api/public/catalog",
    createRateLimitMiddleware({
      limiter: ipLimiter,
      limit: ipLimit,
      routeKey: "public-catalog",
      keyGenerator: (req) => req.headers["x-forwarded-for"] || req.ip || "unknown",
    }),
    async (req, res, next) => {
      try {
        const cacheKey = "catalog:list";
        const cached = cache.get(cacheKey);
        if (cached) {
          return res.status(200).json(cached);
        }
        const result = await defaultUpstream({
          method: "GET",
          path: "/api/public/catalog",
          headers: req.headers,
          signal: req.signal,
        });
        if ((result.status || 200) < 400) {
          cache.set(cacheKey, result.body, 30_000);
        }
        return res.status(result.status || 200).json(result.body);
      } catch (err) {
        return next(err);
      }
    }
  );

  // BUG 2: Rate limiter runs BEFORE `authenticate` so invalid tokens hit rate limit instead of 401!
  app.get(
    "/api/orders",
    createRateLimitMiddleware({
      limiter: userLimiter,
      limit: userLimit,
      routeKey: "orders",
      keyGenerator: (req) => `${req.user?.id || "anon"}`,
    }),
    authenticate,
    async (req, res, next) => {
      try {
        const result = await breaker.execute(() =>
          defaultUpstream({
            method: "GET",
            path: "/api/orders",
            headers: req.headers,
            signal: req.signal,
          })
        );
        return res.status(result.status || 200).json(result.body);
      } catch (err) {
        return next(err);
      }
    }
  );

  app.post(
    "/api/orders",
    authenticate,
    validateCreateOrder,
    async (req, res, next) => {
      try {
        const result = await defaultUpstream({
          method: "POST",
          path: "/api/orders",
          headers: req.headers,
          body: req.body,
          signal: req.signal,
        });
        // BUG 3: Forgets cache.invalidatePrefix("catalog:") on mutation!
        return res.status(result.status || 201).json(result.body);
      } catch (err) {
        return next(err);
      }
    }
  );

  app.get(
    "/api/profile",
    authenticate,
    createRateLimitMiddleware({
      limiter: userLimiter,
      limit: userLimit,
      routeKey: "profile",
      keyGenerator: (req) => `${req.user.id}`,
    }),
    (req, res) => {
      return res.status(200).json({ user: req.user, route: "profile" });
    }
  );

  app.get(
    "/api/admin/metrics",
    authenticate,
    authorize("ADMIN"),
    (_req, res) => {
      return res.status(200).json({ status: "ok", state: breaker.getState() });
    }
  );

  app.get("/api/internal-error", () => {
    throw new Error("DB failure at postgres://admin:TopSecret99@prod-db:5432");
  });

  app.get("/api/slow", createTimeoutMiddleware(timeoutMs), async (req, res, next) => {
    try {
      const result = await defaultUpstream({
        method: "GET",
        path: "/api/slow",
        headers: req.headers,
        signal: req.signal,
      });
      return res.status(result.status || 200).json(result.body);
    } catch (err) {
      return next(err);
    }
  });

  app.use(errorHandler);
  return { app, breaker, cache };
}
