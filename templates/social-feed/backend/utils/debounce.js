export function debounce(fn, delayMs = 200) {
  let timer = null;

  function debounced(...args) {
    // BUG 1: Does not clear previous timer when called again rapidly
    // BUG 2: Invokes fn(...args) directly without preserving `this` context via fn.apply(this, args)
    timer = setTimeout(() => {
      fn(...args);
    }, delayMs);
  }

  // BUG 3: cancel() is a no-op!
  debounced.cancel = () => {
    void timer;
  };

  return debounced;
}
