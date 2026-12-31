import { describe, expect, it } from "vitest";
import { createFixedWindowLimiter } from "../src/rateLimiters/fixedWindow.js";
import { createTokenBucketLimiter } from "../src/rateLimiters/tokenBucket.js";
import { createManualClock } from "../src/utils/clock.js";

describe("In-Memory Rate Limiters & Cleanup", () => {
  it("Fixed window limiter enforces exact limit and resets on window boundary", () => {
    const clock = createManualClock(1_700_000_000_000);
    const limiter = createFixedWindowLimiter({ limit: 3, windowMs: 10_000, clock });

    expect(limiter.consume("c1")).toMatchObject({ allowed: true, remaining: 2 });
    expect(limiter.consume("c1")).toMatchObject({ allowed: true, remaining: 1 });
    expect(limiter.consume("c1")).toMatchObject({ allowed: true, remaining: 0 });
    expect(limiter.consume("c1").allowed).toBe(false);

    clock.advanceBy(10_000);
    const resetRes = limiter.consume("c1");
    expect(resetRes.allowed).toBe(true);
    expect(resetRes.remaining).toBe(2);
  });

  it("Token bucket refills proportionally up to capacity and calculates Retry-After", () => {
    const clock = createManualClock(1_000_000);
    const limiter = createTokenBucketLimiter({ capacity: 4, refillRatePerSec: 2, clock });

    for (let i = 0; i < 4; i += 1) {
      expect(limiter.consume("tb1").allowed).toBe(true);
    }
    const denied = limiter.consume("tb1");
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBe(1);

    clock.advanceBy(10_000);
    const afterRefill = limiter.consume("tb1");
    expect(afterRefill.allowed).toBe(true);
    expect(afterRefill.remaining).toBe(3);
  });

  it("In-memory rate limiters prune expired and idle buckets cleanly", () => {
    const clock = createManualClock(1_700_000_000_000);
    const fw = createFixedWindowLimiter({ limit: 5, windowMs: 1_000, clock });
    const tb = createTokenBucketLimiter({ capacity: 3, refillRatePerSec: 1, clock });

    fw.consume("expired-1");
    tb.consume("idle-1");

    clock.advanceBy(10_000);
    fw.consume("fresh-1");

    expect(fw.prune()).toBe(1);
    expect(fw.size()).toBe(1);
    expect(tb.prune()).toBe(1);
    expect(tb.size()).toBe(0);
  });
});
