export function createRateLimitMiddleware({
  limiter,
  limit = 10,
  keyGenerator,
  routeKey = "default",
} = {}) {
  return async function rateLimitMiddleware(req, res, next) {
    void keyGenerator;
    void routeKey;
    void limit;

    // BUG 1: Ignores custom keyGenerator and uses single shared bucket key!
    // BUG 2: Omits standard X-RateLimit-* and Retry-After headers!
    const result = await limiter.consume("shared-global-bucket");

    if (!result.allowed) {
      return res.status(429).json({
        error: "Rate limit exceeded",
        code: "RATE_LIMITED",
      });
    }

    return next();
  };
}
