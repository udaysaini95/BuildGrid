# AegisGateway — Express Middleware, Rate Limiting & Resilience

**Difficulty:** `MEDIUM` · **Time Limit:** `60 minutes` · **Verification Suite:** `16 automated tests`  
**Stack:** Pure Node.js & Express (zero Redis or external database dependencies), JWT (`jsonwebtoken`), Vitest, Supertest

---

## Overview

AegisGateway is a lightweight, self-contained Node.js & Express API gateway handling authentication, role-based authorization, in-memory rate limiting, TTL response caching, deep isolation cloning, circuit breaking, idempotent retries, timeout cancellation, dependency health checks, and production error redaction.

You are inheriting a gateway codebase with buggy rate limiters, an unimplemented token-bucket algorithm, misordered Express middleware, cache staleness/mutation leaks, circuit breaker `this`-binding and state-reset issues, unsafe POST retries, incomplete `AbortController` timeouts, double-`next()` errors, and swallowed health failures. Fix and implement the modules cleanly so all **16 verification tests** pass.

---

## Repository Structure

```text
api-gateway/
├── src/
│   ├── app.js                            # createGatewayApp({ clock, upstreamHandler, checkDependency, ... })
│   ├── config/constants.js               # JWT secret & expiry
│   ├── cache/
│   │   └── memoryCache.js                # TTL cache + prefix invalidation + isolation cloning
│   ├── health/
│   │   └── healthCheck.js                # /health dependency check router
│   ├── middleware/
│   │   ├── auth.js                       # HS256 JWT verification
│   │   ├── authorize.js                  # Role-based access control
│   │   ├── errorHandler.js               # Central handler + production redaction
│   │   ├── logger.js                     # Non-blocking request logging
│   │   ├── rateLimitMiddleware.js        # Key extraction, X-RateLimit-*, Retry-After
│   │   ├── requestValidator.js           # Payload validation
│   │   └── timeout.js                    # Request deadline + AbortSignal guard
│   ├── rateLimiters/
│   │   ├── fixedWindow.js                # Fixed-window counter + prune()
│   │   └── tokenBucket.js                # Token bucket algorithm (implement from scratch)
│   ├── resilience/
│   │   ├── circuitBreaker.js             # CLOSED / OPEN / HALF_OPEN state machine
│   │   └── retryClient.js                # Idempotency-aware retry executor
│   └── utils/
│       ├── appError.js                   # Typed HTTP error class
│       ├── clock.js                      # System / deterministic clock wrapper
│       └── deepClone.js                  # Cycle-safe deep clone utility
└── test/                                 # Verification suite (locked)
    ├── gatewayMiddleware.test.js
    ├── rateLimiting.test.js
    ├── resilienceAndCaching.test.js
    └── helpers/authHelper.js
```

---

## Gateway Endpoints (`src/app.js`)

| Endpoint | Middleware & Auth | Expected Behavior |
| --- | --- | --- |
| `GET /health` | Public + `checkDependency()` | Returns `200` `{ status: "ok" }` when healthy; `503` `{ status: "degraded" }` when dependency throws or returns `false`. |
| `POST /api/auth/login` | Strict IP brute-force `loginLimiter` | Rejects empty `email` (`400`), throttles rapid excess attempts with `429` + `Retry-After`. |
| `GET /api/public/catalog` | Per-IP `ipLimiter` + `memoryCache` (`catalog:list`, 30s TTL) | Isolates limits per client IP, caches upstream `200` responses, emits `X-RateLimit-*` headers. |
| `GET /api/orders` | `authenticate` **before** per-user `userLimiter` + `breaker` | Invalid/missing tokens return `401` before consuming user rate limits; protected by `CircuitBreaker`. |
| `POST /api/orders` | `authenticate` -> `validateCreateOrder` | Invalid body returns `400` via single `next(err)` call; successful mutation invalidates `catalog:` cache entries. |
| `GET /api/profile` | `authenticate` + per-user `profileLimiter` (`routeKey: "profile"`) | Isolated from `/api/orders` user quota so exhausting one route does not starve another. |
| `GET /api/admin/metrics` | `authenticate` + `authorize("ADMIN")` | Rejects non-`ADMIN` tokens with `403`. |
| `GET /api/slow` | `createTimeoutMiddleware(timeoutMs)` | Triggers `req.signal` (`AbortController.abort()`) and replies `504` on timeout without double-header crashes. |

---

## Core Module Specifications

### 1. Fixed-Window Limiter (`src/rateLimiters/fixedWindow.js`)
`createFixedWindowLimiter({ limit, windowMs, clock })` -> `{ consume(key), prune(), size() }`
- Allows strictly up to `limit` requests within each `[windowStart, windowStart + windowMs)` bucket; resets cleanly on the exact boundary (`now - windowStart >= windowMs`).
- `.prune()` evicts expired buckets and returns the number of pruned entries so memory stays bounded.

### 2. Token Bucket Limiter (`src/rateLimiters/tokenBucket.js` — implement from scratch)
`createTokenBucketLimiter({ capacity, refillRatePerSec, clock })` -> `{ consume(key, cost = 1), prune(), size() }`
- Each new key starts full with `capacity` tokens.
- On `.consume(key, cost)`, lazily refills:  
  `tokens = Math.min(capacity, tokens + ((now - lastRefillMs) / 1000) * refillRatePerSec)`
- If `tokens >= cost`: deduct `tokens -= cost` and return `{ allowed: true, remaining: Math.floor(tokens), resetAtMs, retryAfterSeconds: 0 }`.
- If `tokens < cost`: keep replenished token count, return `{ allowed: false, remaining: 0, resetAtMs, retryAfterSeconds: Math.ceil((cost - tokens) / refillRatePerSec) }`.
- `.prune()` removes idle buckets that have fully replenished back to `capacity`.

### 3. Rate Limit Middleware (`src/middleware/rateLimitMiddleware.js`)
- Evaluates `keyGenerator(req)` combined with `routeKey` rather than a single global bucket.
- Sets `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` on responses, plus `Retry-After` and **`429 Too Many Requests`** when denied.

### 4. Authentication, Validation & Error Redaction (`auth.js`, `authorize.js`, `requestValidator.js`, `errorHandler.js`)
- Reject unsigned `alg: "none"` JWT tokens and enforce strict `HS256` signature & expiry verification (`401`).
- Never invoke `next()` twice inside middleware (`requestValidator.js`).
- When `NODE_ENV === "production"`, `errorHandler` must redact internal stack traces and raw non-`AppError` error messages from HTTP `500` responses.

### 5. TTL Cache & Deep Clone (`memoryCache.js`, `deepClone.js`)
- `createMemoryCache`: Honors `clock.now()` against entry expiration (`ttlMs`), implements `.invalidatePrefix(prefix)` deleting matching keys, and deep-clones both reads and writes.
- `deepClone(value, seen = new WeakMap())`: Recursively clones nested plain objects, arrays, `Date`, `Map`, and `Set` while tracking circular references cleanly via `WeakMap` so mutating returned cached objects cannot poison cache state.

### 6. Resilience & Timeouts (`circuitBreaker.js`, `retryClient.js`, `timeout.js`)
- **`CircuitBreaker`:** Binds `.execute` safely so detached calls (`const exec = breaker.execute`) retain `this` context; transitions `OPEN` -> `HALF_OPEN` after `resetTimeoutMs`; resets to `CLOSED` with `failures = 0` on a successful `HALF_OPEN` probe.
- **`executeWithRetry`:** Retries idempotent HTTP methods (`GET`, `HEAD`, `OPTIONS`, `PUT`, `DELETE`) OR `POST` requests carrying an explicit `Idempotency-Key` header; never retries un-idempotent `POST` mutations lacking `Idempotency-Key`.
- **`createTimeoutMiddleware`:** Calls `controller.abort()` on deadline, checks `res.headersSent` / response completion state cleanly to avoid `ERR_HTTP_HEADERS_SENT`.

---

## Running & Testing

```bash
npm test
```

No Docker service containers, Redis server, or external database are needed beyond standard Node.js runtime dependencies (`npm install` -> `npm test`).

---

## Locked (Read-Only) Paths

You **cannot modify** these paths during the assessment:
- `README.md`
- `test/**`
- `vitest.config.js`, `package.json`, `package-lock.json`
- `buildgrid.json`

New helper files may be added under `src/**`.
