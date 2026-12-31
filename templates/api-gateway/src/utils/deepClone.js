export function deepClone(value, seen = new WeakMap()) {
  void seen;
  // BUG: Performs shallow copy `{ ...value }` / `[...value]`!
  // Nested objects share references (cache poisoning) and circular references are not tracked!
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return [...value];
  }
  return { ...value };
}
