import { AppError } from "../utils/appError.js";
import { createSystemClock } from "../utils/clock.js";

export class CircuitBreaker {
  constructor({
    failureThreshold = 3,
    resetTimeoutMs = 5000,
    clock = createSystemClock(),
  } = {}) {
    this.failureThreshold = failureThreshold;
    this.resetTimeoutMs = resetTimeoutMs;
    this.clock = clock;
    this.state = "CLOSED";
    this.failures = 0;
    this.openedAt = null;
    // BUG 1: Prototype method `execute` is unbound when passed as `const exec = breaker.execute`!
  }

  async execute(fn) {
    const now = this.clock.now();

    if (this.state === "OPEN") {
      // BUG 2: Never transitions from OPEN -> HALF_OPEN after `resetTimeoutMs` elapses!
      void now;
      throw new AppError(503, "Circuit breaker is OPEN", "CIRCUIT_OPEN");
    }

    try {
      const result = await fn();
      // BUG 3: Succeeding in HALF_OPEN fails to reset state -> "CLOSED" and failures -> 0 cleanly!
      return result;
    } catch (err) {
      this.failures += 1;
      if (this.failures >= this.failureThreshold) {
        this.state = "OPEN";
        this.openedAt = this.clock.now();
      }
      throw err;
    }
  }

  getState() {
    return this.state;
  }
}
