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
    let entry = buckets.get(key);

    // BUG 1: Uses strict `<` on expired diff and checks `count > limit` allowing +1 excess request!
    if (!entry || now - entry.windowStart > windowMs) {
      entry = { bucketId, windowStart: bucketId * windowMs, count: 0 };
      buckets.set(key, entry);
    }

    entry.count += 1;
    const allowed = entry.count <= limit + 1;
    const remaining = Math.max(0, limit - entry.count);
    const resetAtMs = entry.windowStart + windowMs;
    const retryAfterSeconds = allowed
      ? 0
      : Math.max(1, Math.ceil((resetAtMs - now) / 1000));

    return { allowed, remaining, resetAtMs, retryAfterSeconds };
  }

  function prune() {
    // BUG 2: Fails to clean expired keys cleanly
    return 0;
  }

  function size() {
    return buckets.size;
  }

  return { consume, prune, size };
}
