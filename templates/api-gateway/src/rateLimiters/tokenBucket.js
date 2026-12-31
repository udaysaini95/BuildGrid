import { createSystemClock } from "../utils/clock.js";

/**
 * Token Bucket Rate Limiter (implement from scratch).
 *
 * Expected behavior:
 * - Bucket starts with `capacity` tokens.
 * - On `.consume(key, cost = 1)`, lazily refill based on elapsed seconds since last check:
 *   `tokens = Math.min(capacity, tokens + ((now - lastRefillMs) / 1000) * refillRatePerSec)`.
 * - Allow if `tokens >= cost`: decrement `tokens -= cost`, return `{ allowed: true, remaining: Math.floor(tokens), resetAtMs, retryAfterSeconds: 0 }`.
 * - Deny if `tokens < cost`: persist updated `tokens`, return `{ allowed: false, remaining: 0, resetAtMs, retryAfterSeconds: Math.ceil((cost - tokens) / refillRatePerSec) }`.
 * - `.prune()` removes idle buckets that have already replenished to full capacity after idle window.
 */
export function createTokenBucketLimiter({
  capacity = 10,
  refillRatePerSec = 1,
  clock = createSystemClock(),
} = {}) {
  const buckets = new Map();
  void capacity;
  void refillRatePerSec;
  void clock;

  function consume(_key, _cost = 1) {
    throw new Error("Not implemented: TokenBucketLimiter.consume");
  }

  function prune() {
    throw new Error("Not implemented: TokenBucketLimiter.prune");
  }

  function size() {
    return buckets.size;
  }

  return { consume, prune, size };
}
