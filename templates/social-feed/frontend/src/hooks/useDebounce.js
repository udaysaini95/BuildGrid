import { useEffect, useState } from "react";

export function useDebounce(value, delayMs = 200) {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    // BUG: Schedules timeout without returning cleanup `() => clearTimeout(timer)`, leaking timers on rapid edits & unmount!
    setTimeout(() => {
      setDebounced(value);
    }, delayMs);
  }, [value, delayMs]);

  return debounced;
}
