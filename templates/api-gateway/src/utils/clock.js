export function createSystemClock() {
  return {
    now: () => Date.now(),
  };
}

export function createManualClock(initialMs = 1_700_000_000_000) {
  let current = initialMs;
  return {
    now: () => current,
    advanceBy: (ms) => {
      current += Math.max(0, Number(ms) || 0);
      return current;
    },
    set: (ms) => {
      current = Number(ms);
      return current;
    },
  };
}
