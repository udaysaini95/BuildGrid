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
    if (clock.now() >= entry.expiresAt) {
      store.delete(key);
      return null;
    }
    return deepClone(entry.value);
  }

  function set(key, value, ttlMs = defaultTtlMs) {
    const ttl = Math.max(1, Number(ttlMs) || defaultTtlMs);
    store.set(key, {
      value: deepClone(value),
      expiresAt: clock.now() + ttl,
    });
  }

  function invalidatePrefix(prefix = "") {
    let removed = 0;
    for (const k of store.keys()) {
      if (k.startsWith(prefix)) {
        store.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  function size() {
    return store.size;
  }

  return { get, set, invalidatePrefix, size };
}
