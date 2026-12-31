import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createGatewayApp } from "../src/app.js";
import { validateCreateOrder } from "../src/middleware/requestValidator.js";
import { createManualClock } from "../src/utils/clock.js";
import { issueJwt } from "./helpers/authHelper.js";

describe("Gateway Middleware, Rate Limit Policies & JWT Security", () => {
  it("Isolates per-IP traffic and emits standard X-RateLimit and Retry-After headers", async () => {
    const clock = createManualClock(1_700_000_000_000);
    const { app } = createGatewayApp({ clock, ipLimit: 2 });

    const r1 = await request(app).get("/api/public/catalog").set("X-Forwarded-For", "10.0.0.1");
    expect(r1.status).toBe(200);
    expect(r1.headers["x-ratelimit-limit"]).toBe("2");
    expect(r1.headers["x-ratelimit-remaining"]).toBe("1");
    expect(Number(r1.headers["x-ratelimit-reset"])).toBeGreaterThan(0);

    expect((await request(app).get("/api/public/catalog").set("X-Forwarded-For", "10.0.0.1")).status).toBe(200);

    const blocked = await request(app).get("/api/public/catalog").set("X-Forwarded-For", "10.0.0.1");
    expect(blocked.status).toBe(429);
    expect(blocked.headers["x-ratelimit-remaining"]).toBe("0");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThanOrEqual(1);

    const otherIp = await request(app).get("/api/public/catalog").set("X-Forwarded-For", "10.0.0.2");
    expect(otherIp.status).toBe(200);
  });

  it("Executes authentication before per-user rate limit so invalid tokens return 401", async () => {
    const clock = createManualClock(1_700_000_000_000);
    const { app } = createGatewayApp({ clock, userLimit: 1 });

    for (let i = 0; i < 4; i += 1) {
      const res = await request(app)
        .get("/api/orders")
        .set("Authorization", "Bearer malformed-token");
      expect(res.status).toBe(401);
    }

    const valid = await request(app)
      .get("/api/orders")
      .set("Authorization", `Bearer ${issueJwt({ id: "clean-user" })}`);
    expect(valid.status).toBe(200);
  });

  it("Isolates per-user and per-route limits without cross-route starvation", async () => {
    const clock = createManualClock(1_700_000_000_000);
    const { app } = createGatewayApp({ clock, userLimit: 2 });
    const u1 = issueJwt({ id: "user-A", role: "USER" });
    const u2 = issueJwt({ id: "user-B", role: "USER" });

    expect((await request(app).get("/api/orders").set("X-Forwarded-For", "192.168.1.50").set("Authorization", `Bearer ${u1}`)).status).toBe(200);
    expect((await request(app).get("/api/orders").set("X-Forwarded-For", "192.168.1.50").set("Authorization", `Bearer ${u1}`)).status).toBe(200);
    expect((await request(app).get("/api/orders").set("X-Forwarded-For", "192.168.1.50").set("Authorization", `Bearer ${u1}`)).status).toBe(429);

    expect((await request(app).get("/api/orders").set("X-Forwarded-For", "192.168.1.50").set("Authorization", `Bearer ${u2}`)).status).toBe(200);
    expect((await request(app).get("/api/profile").set("Authorization", `Bearer ${u1}`)).status).toBe(200);
  });

  it("Enforces strict brute-force rate limit on login endpoint", async () => {
    const clock = createManualClock(1_700_000_000_000);
    const { app } = createGatewayApp({ clock, loginLimit: 3 });

    for (let i = 0; i < 3; i += 1) {
      const ok = await request(app)
        .post("/api/auth/login")
        .set("X-Forwarded-For", "203.0.113.10")
        .send({ email: "victim@example.com" });
      expect(ok.status).toBe(200);
    }

    const locked = await request(app)
      .post("/api/auth/login")
      .set("X-Forwarded-For", "203.0.113.10")
      .send({ email: "victim@example.com" });
    expect(locked.status).toBe(429);
    expect(locked.headers["retry-after"]).toBeTruthy();
  });

  it("Rejects unsigned JWT alg:none tokens with 401 and low-privilege roles with 403", async () => {
    const { app } = createGatewayApp();
    const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ id: "hacker", role: "ADMIN" })).toString("base64url");
    const unsignedToken = `${header}.${payload}.`;

    const resNone = await request(app)
      .get("/api/admin/metrics")
      .set("Authorization", `Bearer ${unsignedToken}`);
    expect(resNone.status).toBe(401);

    const userTok = issueJwt({ id: "low-u", role: "USER" });
    const adminTok = issueJwt({ id: "high-a", role: "ADMIN" });
    expect((await request(app).get("/api/admin/metrics").set("Authorization", `Bearer ${userTok}`)).status).toBe(403);
    expect((await request(app).get("/api/admin/metrics").set("Authorization", `Bearer ${adminTok}`)).status).toBe(200);
  });

  it("Validation middleware returns 400 cleanly without invoking next() twice", () => {
    const nextSpy = vi.fn();
    validateCreateOrder({ body: { sku: "", quantity: -1 } }, {}, nextSpy);

    expect(nextSpy).toHaveBeenCalledTimes(1);
    expect(nextSpy.mock.calls[0][0]).toBeInstanceOf(Error);
  });
});
