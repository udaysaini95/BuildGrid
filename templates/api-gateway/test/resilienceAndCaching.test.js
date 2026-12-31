import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createGatewayApp } from "../src/app.js";
import { createMemoryCache } from "../src/cache/memoryCache.js";
import { CircuitBreaker } from "../src/resilience/circuitBreaker.js";
import { executeWithRetry } from "../src/resilience/retryClient.js";
import { createManualClock } from "../src/utils/clock.js";
import { deepClone } from "../src/utils/deepClone.js";
import { issueJwt } from "./helpers/authHelper.js";

describe("In-Memory Cache, Resilience Patterns & Production Errors", () => {
  it("In-memory TTL cache expires stale entries and invalidates prefixes on mutation", async () => {
    const clock = createManualClock(1_000_000);
    const unitCache = createMemoryCache({ defaultTtlMs: 1000, clock });
    unitCache.set("k:1", { count: 1 }, 250);
    expect(unitCache.get("k:1")).toEqual({ count: 1 });

    clock.advanceBy(260);
    expect(unitCache.get("k:1")).toBeNull();

    let calls = 0;
    const { app } = createGatewayApp({
      clock,
      upstreamHandler: async ({ method }) => {
        if (method === "GET") {
          calls += 1;
          return { status: 200, headers: {}, body: { version: calls } };
        }
        return { status: 201, headers: {}, body: { created: true } };
      },
    });

    const userTok = issueJwt({ id: "cache-u" });
    expect((await request(app).get("/api/public/catalog")).body.version).toBe(1);
    expect((await request(app).get("/api/public/catalog")).body.version).toBe(1);

    await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${userTok}`)
      .send({ sku: "SKU-1", quantity: 1 });

    expect((await request(app).get("/api/public/catalog")).body.version).toBe(2);
  });

  it("Deep clone isolates cached nested objects from caller mutations and cycles", () => {
    const clock = createManualClock(1_000_000);
    const cache = createMemoryCache({ clock });
    const source = { nested: { items: [{ tag: "orig" }] }, tags: new Set(["a"]) };
    cache.set("obj:1", source);

    source.nested.items[0].tag = "mutated-outside";
    const read1 = cache.get("obj:1");
    read1.nested.items[0].tag = "poisoned-by-caller";

    const read2 = cache.get("obj:1");
    expect(read2.nested.items[0].tag).toBe("orig");

    const cyclic = { name: "node" };
    cyclic.self = cyclic;
    const clonedCycle = deepClone(cyclic);
    expect(clonedCycle).not.toBe(cyclic);
    expect(clonedCycle.self).toBe(clonedCycle);
  });

  it("Circuit breaker transitions OPEN -> HALF_OPEN -> CLOSED and preserves this binding", async () => {
    const clock = createManualClock(1_000_000);
    const breaker = new CircuitBreaker({ failureThreshold: 2, resetTimeoutMs: 2_000, clock });
    const detachedExecute = breaker.execute;

    await expect(detachedExecute(() => Promise.resolve("ok"))).resolves.toBe("ok");
    await expect(breaker.execute(() => Promise.reject(new Error("fail-1")))).rejects.toThrow();
    await expect(breaker.execute(() => Promise.reject(new Error("fail-2")))).rejects.toThrow();
    expect(breaker.getState()).toBe("OPEN");

    await expect(breaker.execute(() => Promise.resolve("fast-fail"))).rejects.toMatchObject({
      statusCode: 503,
    });

    clock.advanceBy(2_100);
    await expect(breaker.execute(() => Promise.resolve("recovered"))).resolves.toBe("recovered");
    expect(breaker.getState()).toBe("CLOSED");
  });

  it("Retry client retries GET and Idempotency-Key POST without duplicating unsafe POST", async () => {
    let getAttempts = 0;
    const getResult = await executeWithRetry({
      method: "GET",
      maxRetries: 2,
      backoffMs: 2,
      operation: async () => {
        getAttempts += 1;
        if (getAttempts < 3) throw new Error("transient");
        return "ok-get";
      },
    });
    expect(getResult).toBe("ok-get");
    expect(getAttempts).toBe(3);

    const postSpy = vi.fn().mockRejectedValue(new Error("Upstream 502 after write"));
    await expect(
      executeWithRetry({
        method: "POST",
        headers: {},
        maxRetries: 3,
        backoffMs: 2,
        operation: postSpy,
      })
    ).rejects.toThrow("Upstream 502");
    expect(postSpy).toHaveBeenCalledTimes(1);

    let idemAttempts = 0;
    const idemPost = await executeWithRetry({
      method: "POST",
      headers: { "idempotency-key": "idem-1" },
      maxRetries: 2,
      backoffMs: 2,
      operation: async () => {
        idemAttempts += 1;
        if (idemAttempts < 2) throw new Error("transient");
        return "ok-idem";
      },
    });
    expect(idemPost).toBe("ok-idem");
    expect(idemAttempts).toBe(2);
  });

  it("Timeout middleware triggers AbortSignal and avoids double response headers", async () => {
    let observedAbort = false;
    const { app } = createGatewayApp({
      timeoutMs: 35,
      upstreamHandler: ({ signal }) =>
        new Promise((resolve) => {
          signal?.addEventListener("abort", () => {
            observedAbort = true;
          });
          setTimeout(() => {
            resolve({ status: 200, headers: {}, body: { late: true } });
          }, 90);
        }),
    });

    const res = await request(app).get("/api/slow");
    expect(res.status).toBe(504);
    await new Promise((r) => setTimeout(r, 85));
    expect(observedAbort).toBe(true);
  });

  it("Health endpoint reports 503 degraded when dependency probe fails", async () => {
    const healthy = createGatewayApp({ checkDependency: async () => true });
    const okRes = await request(healthy.app).get("/health");
    expect(okRes.status).toBe(200);
    expect(okRes.body.status).toBe("ok");

    const degraded = createGatewayApp({
      checkDependency: async () => {
        throw new Error("Upstream datastore unreachable");
      },
    });
    const errRes = await request(degraded.app).get("/health");
    expect(errRes.status).toBe(503);
    expect(errRes.body.status).toBe("degraded");
  });

  it("Global error handler redacts stack traces and secrets in production mode", async () => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const { app } = createGatewayApp();
      const res = await request(app).get("/api/internal-error");

      expect(res.status).toBe(500);
      expect(res.body.stack).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain("TopSecret99");
      expect(res.body.error).toBe("Internal server error");
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });
});
