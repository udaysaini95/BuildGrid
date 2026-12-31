import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../backend/app.js";
import { JWT_SECRET } from "../backend/config/constants.js";
import { clearTestDb, startTestDb, stopTestDb } from "./helpers/dbHelper.js";

const app = createApp();

beforeAll(async () => {
  await startTestDb();
}, 25000);

afterAll(async () => {
  await stopTestDb();
}, 15000);

beforeEach(async () => {
  await clearTestDb();
});

describe("ShopGrid Auth & JWT Security", () => {
  it("Rejects invalid password on login with 401", async () => {
    await request(app).post("/api/auth/register").send({
      name: "Alice",
      email: "alice@shopgrid.dev",
      password: "CorrectPassword123!",
    });

    const bad = await request(app).post("/api/auth/login").send({
      email: "alice@shopgrid.dev",
      password: "CompletelyWrongPassword!",
    });
    expect(bad.status).toBe(401);
    expect(bad.body.token).toBeUndefined();
  });

  it("Rejects tampered or malformed JWT signature", async () => {
    const forgedToken = jwt.sign({ id: "000000000000000000000001", email: "bad@evil.dev" }, "wrong-secret");
    const res1 = await request(app)
      .get("/api/cart")
      .set("Authorization", `Bearer ${forgedToken}`);
    expect(res1.status).toBe(401);

    const reg = await request(app).post("/api/auth/register").send({
      name: "Alice",
      email: "alice@shopgrid.dev",
      password: "Password123!",
    });
    const resWrongScheme = await request(app)
      .get("/api/cart")
      .set("Authorization", `Token ${reg.body.token}`);
    expect(resWrongScheme.status).toBe(401);
  });

  it("Rejects expired JWT tokens with 401", async () => {
    const expired = jwt.sign(
      { id: "000000000000000000000001", email: "alice@shopgrid.dev" },
      JWT_SECRET,
      { expiresIn: -10 }
    );
    const res = await request(app)
      .get("/api/cart")
      .set("Authorization", `Bearer ${expired}`);
    expect(res.status).toBe(401);
  });
});
