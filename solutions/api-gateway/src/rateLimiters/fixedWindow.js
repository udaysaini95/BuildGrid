import { createSystemClock } from "../utils/clock.js";

export function createFixedWindowLimiter({
  limit = 10,
  windowMs = 60_000,
  clock = createSystemClock(),
} = {}) {
  const buckets = new Map();

  function consume(key) {
    const now = clock.now();
    const bucketId = Math.floor(now / windowMs);
    const windowStart = bucketId * windowMs;
    const resetAtMs = windowStart + windowMs;
    let entry = buckets.get(key);

    if (!entry || entry.bucketId !== bucketId) {
      entry = { bucketId, windowStart, count: 0 };
      buckets.set(key, entry);
    }

    if (entry.count >= limit) {
      return {
        allowed: false,
        remaining: 0,
        resetAtMs,
        retryAfterSeconds: Math.max(1, Math.ceil((resetAtMs - now) / 1000)),
      };
    }

    entry.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, limit - entry.count),
      resetAtMs,
      retryAfterSeconds: 0,
    };
  }

  function prune() {
    const currentBucket = Math.floor(clock.now() / windowMs);
    let removed = 0;
    for (const [key, entry] of buckets.entries()) {
      if (entry.bucketId < currentBucket) {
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
