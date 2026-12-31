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
    this.execute = this.execute.bind(this);
    this.getState = this.getState.bind(this);
  }

  async execute(fn) {
    const now = this.clock.now();

    if (this.state === "OPEN") {
      if (this.openedAt !== null && now - this.openedAt >= this.resetTimeoutMs) {
        this.state = "HALF_OPEN";
      } else {
        throw new AppError(503, "Circuit breaker is OPEN", "CIRCUIT_OPEN");
      }
    }

    try {
      const result = await fn();
      this.state = "CLOSED";
      this.failures = 0;
      this.openedAt = null;
      return result;
    } catch (err) {
      if (this.state === "HALF_OPEN") {
        this.state = "OPEN";
        this.openedAt = this.clock.now();
      } else {
        this.failures += 1;
        if (this.failures >= this.failureThreshold) {
          this.state = "OPEN";
          this.openedAt = this.clock.now();
        }
      }
      throw err;
    }
  }

  getState() {
    return this.state;
  }
}
