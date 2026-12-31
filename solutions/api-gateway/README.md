# AegisGateway — Reference Solution Guide

| Module | Issue / Stub | Solution |
| --- | --- | --- |
| `src/rateLimiters/fixedWindow.js` | Boundary comparison `>`, off-by-one `limit + 1`, empty `.prune()`. | Align discrete integer windows `Math.floor(now / windowMs)`, reject at `entry.count >= limit`, prune old buckets. |
| `src/rateLimiters/tokenBucket.js` | *From scratch stub.* | Replenish proportional tokens from elapsed time capped at `capacity`, return deficit `retryAfterSeconds`, prune full idle buckets. |
| `src/middleware/rateLimitMiddleware.js` & `src/app.js` | Shared global bucket, omitted headers, ran before `authenticate`, missed `/api/auth/login` brute-force protection. | Authenticate before per-user/per-route limits, compute scoped keys, emit `X-RateLimit-*` & `Retry-After` headers. |
| `src/middleware/auth.js` | Accepts unsigned `alg: "none"` JWTs. | Enforce `jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] })`. |
| `src/cache/memoryCache.js` & `src/utils/deepClone.js` | Ignored TTL, no-op `invalidatePrefix`, shallow copy leaked nested mutations and crashed on cycles. | Track `expiresAt`, delete prefixed keys on mutations, recursive `deepClone` with `WeakMap` cycle tracking. |
| `src/middleware/requestValidator.js` | Called `next(err)` then trailing `next()`. | Return immediately on validation errors (`return next(err)`). |
| `src/resilience/circuitBreaker.js` | Unbound `this` on detached `execute`, never recovered from `OPEN`. | Bind instance methods in constructor and transition `OPEN -> HALF_OPEN -> CLOSED` on elapsed timeout. |
| `src/resilience/retryClient.js` | Retried non-idempotent `POST` without key. | Retry strictly safe HTTP methods or requests with non-empty `Idempotency-Key`. |
| `src/middleware/timeout.js`, `src/health/healthCheck.js`, `src/middleware/errorHandler.js` | Omitted `AbortController.abort()`, lacked `headersSent` checks, always returned `200` on `/health`, leaked stack traces in `production`. | Abort `AbortSignal` on timeout with `headersSent` guards, fail closed `503` on unhealthy probe, redact errors in `NODE_ENV=production`. |
