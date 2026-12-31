# AegisGateway — Express Middleware, Rate Limiting & Resilience

**Difficulty:** `MEDIUM` · **Time Limit:** `60 minutes` · **Verification Suite:** `16 automated tests`  
**Stack:** Pure Node.js & Express (zero Redis or external database dependencies), JWT (`jsonwebtoken`), Vitest, Supertest

---

## Overview

AegisGateway is a self-contained Node.js & Express API gateway covering in-memory rate limiters (Fixed Window + Token Bucket), middleware ordering, HS256 JWT verification, RBAC, TTL caching with cycle-safe deep cloning, circuit breaking, idempotent retries, timeout `AbortController` handling, health probes, and production error redaction. Use the file explorer on the left to inspect `src/`.

Fix and implement the modules cleanly so all **16 tests** pass.

---

## Error & Rate-Limit Response Contract

```json
{
  "error": "Error message",
  "code": "ERROR_CODE",
  "retryAfterSeconds": 12
}
```
- `retryAfterSeconds` is present on HTTP `429` rate-limit rejections (alongside the `Retry-After` HTTP header).
- When `process.env.NODE_ENV === "production"`, `errorHandler` must redact internal `500` error messages to `"Internal server error"` and omit `stack`.

---

## Gateway Endpoints & Expected Responses (`src/app.js`)

| Route | Auth & Rate Limit | `2xx` Response Body | Error Behavior |
| --- | --- | --- | --- |
| `GET /health` | Public + `checkDependency()` | `200` `{ "status": "ok", "checks": { "upstream": "ok" } }` | `503` `{ "status": "degraded", "checks": { "upstream": "down" } }` if probe throws, times out, or returns `false` |
| `POST /api/auth/login` | Brute-force `loginLimiter` per IP | `200` `{ "loggedIn": true, "email": "..." }` | `400` if `email` missing; `429` (`RATE_LIMITED` + `Retry-After`) when rapid attempts exceed `loginLimit` |
| `GET /api/public/catalog` | Per-IP `ipLimiter` + `memoryCache` (`catalog:list`, `30s` TTL) | `200` cached or upstream body `{ "ok": true, "method": "GET", "path": "/api/public/catalog", ... }` | Emits `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`; `429` on excess per IP |
| `GET /api/orders` | `authenticate` **before** per-user `userLimiter` + `breaker` | `200` upstream JSON | `401` on bad/missing JWT **without** touching quota; `429` on excess; `503` `{ "error": "Circuit breaker is OPEN", "code": "CIRCUIT_OPEN" }` |
| `POST /api/orders` | `authenticate` -> `validateCreateOrder` | `201` upstream JSON + invalidates `"catalog:"` cache prefix | `400` via single `next(err)` call on invalid payload |
| `GET /api/profile` | `authenticate` + isolated per-user `profileLimiter` (`routeKey: "profile"`) | `200` `{ "user": { "id", "email", "role" }, "route": "profile" }` | Quota isolated from `/api/orders` so one route never starves another |
| `GET /api/admin/metrics` | `authenticate` -> `authorize("ADMIN")` | `200` `{ "status": "ok", "state": "CLOSED" }` | `401` unauthenticated; `403` for non-`ADMIN` roles |
| `GET /api/slow` | `createTimeoutMiddleware(timeoutMs)` | `200` upstream JSON if fast | Calls `controller.abort()`, sends `504` `{ "error": "Gateway timeout", "code": "GATEWAY_TIMEOUT" }`, avoids `ERR_HTTP_HEADERS_SENT` |

---

## Core Module Specifications

### 1. Fixed-Window Rate Limiter (`src/rateLimiters/fixedWindow.js`)
`createFixedWindowLimiter({ limit = 10, windowMs = 60_000, clock })` -> `{ consume(key), prune(), size() }`
- Allows strictly up to `limit` requests within `[windowStart, windowStart + windowMs)`. Resets immediately when `now - windowStart >= windowMs`.
- `.consume(key)` returns `{ allowed, remaining, resetAtMs, retryAfterSeconds }`.
- `.prune()` deletes all expired window buckets and returns the count evicted so `size()` stays bounded.

### 2. Token Bucket Rate Limiter (`src/rateLimiters/tokenBucket.js` — Implement from Scratch)
`createTokenBucketLimiter({ capacity = 10, refillRatePerSec = 1, clock })` -> `{ consume(key, cost = 1), prune(), size() }`
- New keys start with `capacity` tokens at `lastRefillMs = now`.
- On `.consume(key, cost)`:
  1. Replenish lazily: `tokens = Math.min(capacity, tokens + ((now - lastRefillMs) / 1000) * refillRatePerSec)`
  2. If `tokens >= cost`: deduct `tokens -= cost`, persist, and return:
     `{ allowed: true, remaining: Math.floor(tokens), resetAtMs, retryAfterSeconds: 0 }`
  3. If `tokens < cost`: persist replenished `tokens` without deducting, return:
     `{ allowed: false, remaining: 0, resetAtMs, retryAfterSeconds: Math.ceil((cost - tokens) / refillRatePerSec) }`
- `.prune()` removes idle buckets that have fully refilled (`tokens >= capacity`) and returns the pruned count.

### 3. Rate Limit Middleware (`src/middleware/rateLimitMiddleware.js`)
- Builds key via `${routeKey}:${keyGenerator(req)}` (never one shared global bucket).
- Sets headers `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` on handled responses, plus `Retry-After` and **`429`** on denial.

### 4. Auth, Validation & Timeouts (`auth.js`, `authorize.js`, `requestValidator.js`, `timeout.js`)
- `authenticate`: Enforces `algorithms: ["HS256"]` to reject unsigned `alg: "none"` JWTs and checks expiration -> **`401`**.
- `validateCreateOrder`: Must call `next(new AppError(400, ...))` **once** (never invoke `next()` twice on invalid bodies).
- `createTimeoutMiddleware`: Triggers `controller.abort()` when `timeoutMs` fires and guards both timeout callback and late downstream writes against `res.headersSent` / completed responses.

### 5. TTL Cache & Cycle-Safe Deep Clone (`cache/memoryCache.js`, `utils/deepClone.js`)
- `createMemoryCache({ defaultTtlMs = 30_000, clock })`:
  - `.get(key)`: Deletes expired entries (`now >= expiresAt`) returning `null`; returns a `deepClone` of cached value so caller mutations cannot corrupt stored cache state.
  - `.set(key, value, ttlMs)`: Stores a `deepClone` with expiration timestamp.
  - `.invalidatePrefix(prefix)`: Removes every key matching `key.startsWith(prefix)` and returns deleted count.
- `deepClone(value, seen = new WeakMap())`:
  - Recursively clones plain objects, arrays, `Date`, `Map`, and `Set` while handling circular references safely via `seen` `WeakMap`.

### 6. Circuit Breaker & Idempotent Retries (`resilience/circuitBreaker.js`, `resilience/retryClient.js`)
- **`CircuitBreaker`:** Binds `.execute` so detached invocation (`const exec = breaker.execute; await exec(...)`) works without losing `this`. Transitions `OPEN` -> `HALF_OPEN` after `resetTimeoutMs`; resets to `CLOSED` with `failures = 0` when a `HALF_OPEN` attempt succeeds.
- **`executeWithRetry`:** Retries idempotent HTTP methods (`GET`, `HEAD`, `OPTIONS`, `PUT`, `DELETE`) or `POST` requests supplying a non-empty `Idempotency-Key` header (case-insensitive); never retries unsafe `POST` requests lacking `Idempotency-Key`.

---

## Running & Testing

```bash
npm test
```

Pure Node.js + Vitest + Supertest (no Docker services or external DBs required). New helper files may be added under `src/**`.

---

## Locked (Read-Only) Paths

- `README.md`
- `test/**`
- `vitest.config.js`, `package.json`, `package-lock.json`
- `buildgrid.json`
