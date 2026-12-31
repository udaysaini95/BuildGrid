import { createSystemClock } from "../utils/clock.js";

export function createTokenBucketLimiter({
  capacity = 10,
  refillRatePerSec = 1,
  clock = createSystemClock(),
} = {}) {
  const buckets = new Map();

  function consume(key, cost = 1) {
    const now = clock.now();
    const state = buckets.get(key) || { tokens: capacity, lastRefillMs: now };

    const elapsedSec = Math.max(0, (now - state.lastRefillMs) / 1000);
    const replenished = Math.min(capacity, state.tokens + elapsedSec * refillRatePerSec);

    if (replenished < cost) {
      buckets.set(key, { tokens: replenished, lastRefillMs: now });
      const deficit = cost - replenished;
      const retryAfterSeconds = Math.max(1, Math.ceil(deficit / refillRatePerSec));
      return {
        allowed: false,
        remaining: 0,
        resetAtMs: now + retryAfterSeconds * 1000,
        retryAfterSeconds,
      };
    }

    const nextTokens = replenished - cost;
    buckets.set(key, { tokens: nextTokens, lastRefillMs: now });
    const msToFull = Math.ceil(((capacity - nextTokens) / refillRatePerSec) * 1000);

    return {
      allowed: true,
      remaining: Math.floor(nextTokens),
      resetAtMs: now + msToFull,
      retryAfterSeconds: 0,
    };
  }

  function prune() {
    const now = clock.now();
    let removed = 0;
    for (const [key, state] of buckets.entries()) {
      const elapsedSec = Math.max(0, (now - state.lastRefillMs) / 1000);
      const currentTokens = state.tokens + elapsedSec * refillRatePerSec;
      if (currentTokens >= capacity) {
        buckets.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  function size() {
    return buckets.size;
  }

  return { consume, prune, size };
}
