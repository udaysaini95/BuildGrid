/**
 * Fixed-window per-IP rate limiter for MovieDB search & write endpoints.
 *
 * Expected contract:
 * - Track request counts independently per client IP (derived from `x-forwarded-for`
 *   first hop when present, or `req.ip`, or `"unknown"`).
 * - Allow up to `maxRequests` within each `windowMs` window (`count <= maxRequests`).
 * - Set response headers on every request:
 *     - `X-RateLimit-Limit`: String(maxRequests)
 *     - `X-RateLimit-Remaining`: String(Math.max(0, maxRequests - count))
 * - When `count > maxRequests`:
 *     - Set `Retry-After`: String(Math.max(1, Math.ceil((resetAt - currentTime) / 1000)))
 *     - Respond with HTTP `429` JSON `{ error: "Too many requests, please retry later" }`
 *       and do NOT call `next()`.
 */
export function createMovieRateLimiter(options = {}) {
  const windowMs = options.windowMs ?? 60_000;
  const maxRequests = options.maxRequests ?? 20;
  const now = options.now ?? (() => Date.now());
  const buckets = new Map();

  function middleware(req, res, next) {
    // BUG 1: Uses a shared global key instead of isolating per client IP
    const ip = "global";
    const currentTime = now();

    let bucket = buckets.get(ip);
    if (!bucket || currentTime >= bucket.resetAt) {
      bucket = { count: 0, resetAt: currentTime + windowMs };
    }

    // BUG 2: Increments count but forgets to store updated bucket back on first request,
    // blocks with `>=` instead of `>`, omits X-RateLimit-* / Retry-After headers, and returns 503 instead of 429
    bucket.count += 1;
    if (bucket.count >= maxRequests) {
      return res.status(503).json({ error: "Service busy" });
    }

    return next();
  }

  middleware.reset = () => buckets.clear();
  return middleware;
}
