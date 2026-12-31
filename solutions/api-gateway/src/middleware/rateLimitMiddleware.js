export function createRateLimitMiddleware({
  limiter,
  limit = 10,
  keyGenerator = (req) => req.ip || "default",
  routeKey = "default",
} = {}) {
  return async function rateLimitMiddleware(req, res, next) {
    try {
      const resolvedLimiter = typeof limiter === "function" ? limiter(req) : limiter;
      const resolvedLimit = typeof limit === "function" ? limit(req) : limit;
      const key = `${routeKey}:${keyGenerator(req)}`;

      const result = await resolvedLimiter.consume(key);
      res.setHeader("X-RateLimit-Limit", String(resolvedLimit));
      res.setHeader("X-RateLimit-Remaining", String(result.remaining));
      res.setHeader(
        "X-RateLimit-Reset",
        String(Math.ceil((result.resetAtMs || Date.now()) / 1000))
      );

      if (!result.allowed) {
        res.setHeader("Retry-After", String(Math.max(1, result.retryAfterSeconds || 1)));
        return res.status(429).json({
          error: "Rate limit exceeded",
          code: "RATE_LIMITED",
          retryAfterSeconds: Math.max(1, result.retryAfterSeconds || 1),
        });
      }

      return next();
    } catch (err) {
      return next(err);
    }
  };
}
