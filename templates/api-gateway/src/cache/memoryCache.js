import { createSystemClock } from "../utils/clock.js";
import { deepClone } from "../utils/deepClone.js";

export function createMemoryCache({
  defaultTtlMs = 30_000,
  clock = createSystemClock(),
} = {}) {
  const store = new Map();

  function get(key) {
    const entry = store.get(key);
    if (!entry) return null;
    // BUG 1: Ignores clock/TTL expiration, serving stale entries indefinitely!
    // BUG 2: Uses buggy shallow deepClone, exposing nested references to mutation!
    void clock;
    return deepClone(entry.value);
  }

  function set(key, value, ttlMs = defaultTtlMs) {
    void ttlMs;
    store.set(key, { value: deepClone(value) });
  }

  function invalidatePrefix(prefix = "") {
    // BUG 3: No-op invalidation leaves stale entries after writes!
    void prefix;
    return 0;
  }

  function size() {
    return store.size;
  }

  return { get, set, invalidatePrefix, size };
}
