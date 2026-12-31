import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../backend/app.js";
import { Product } from "../backend/models/Product.js";
import { clearTestDb, startTestDb, stopTestDb } from "./helpers/dbHelper.js";

const app = createApp();

async function registerCustomer(email = "buyer@shopgrid.dev") {
  const res = await request(app).post("/api/auth/register").send({
    name: "Shopper",
    email,
    password: "Password123!",
  });
  return { token: res.body.token, userId: res.body.user.id };
}

beforeAll(async () => {
  await startTestDb();
}, 25000);

afterAll(async () => {
  await stopTestDb();
}, 15000);

beforeEach(async () => {
  await clearTestDb();
});

describe("ShopGrid Shopping Cart Management", () => {
  it("Increments existing cart item instead of duplicating product entries", async () => {
    const { token } = await registerCustomer();
    const prod = await Product.create({
      name: "Mouse Pad",
      category: "Accessories",
      priceCents: 1999,
      stock: 10,
      sku: "PAD-1",
    });

    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: prod._id.toString(), quantity: 2 });

    const secondRes = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: prod._id.toString(), quantity: 3 });

    expect(secondRes.status).toBe(200);
    expect(secondRes.body.items).toHaveLength(1);
    expect(secondRes.body.items[0].quantity).toBe(5);
    expect(secondRes.body.subtotalCents).toBe(9995);
  });

  it("Rejects invalid productId or missing product when adding to cart", async () => {
    const { token } = await registerCustomer();

    const invalidId = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: "invalid-id", quantity: 1 });
    expect(invalidId.status).toBe(400);

    const missing = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: "507f1f77bcf86cd799439011", quantity: 1 });
    expect(missing.status).toBe(404);
  });

  it("Rejects zero, negative, or non-integer cart quantities", async () => {
    const { token } = await registerCustomer();
    const prod = await Product.create({
      name: "Cable",
      category: "Accessories",
      priceCents: 999,
      stock: 10,
      sku: "CAB-1",
    });

    for (const badQty of [0, -2, 1.5, "abc"]) {
      const res = await request(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${token}`)
        .send({ productId: prod._id.toString(), quantity: badQty });
      expect(res.status).toBe(400);
    }
  });

  it("Enforces product inventory limit when adding or updating cart items", async () => {
    const { token } = await registerCustomer();
    const prod = await Product.create({
      name: "Limited GPU",
      category: "Electronics",
      priceCents: 50000,
      stock: 3,
      sku: "GPU-1",
    });

    const okRes = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: prod._id.toString(), quantity: 2 });
    expect(okRes.status).toBe(200);

    const overRes = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: prod._id.toString(), quantity: 2 });
    expect(overRes.status).toBe(409);

    const overPatch = await request(app)
      .patch(`/api/cart/items/${prod._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ quantity: 4 });
    expect(overPatch.status).toBe(409);
  });

  it("Sets exact quantity on PATCH /api/cart/items/:productId", async () => {
    const { token } = await registerCustomer();
    const prod = await Product.create({
      name: "Webcam",
      category: "Electronics",
      priceCents: 8000,
      stock: 10,
      sku: "CAM-1",
    });

    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: prod._id.toString(), quantity: 2 });

    const patchRes = await request(app)
      .patch(`/api/cart/items/${prod._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ quantity: 4 });

    expect(patchRes.status).toBe(200);
    expect(patchRes.body.items[0].quantity).toBe(4);
    expect(patchRes.body.subtotalCents).toBe(32000);
  });

  it("Removes item cleanly and recalculates cart totals", async () => {
    const { token } = await registerCustomer();
    const p1 = await Product.create({ name: "A", category: "Books", priceCents: 1000, stock: 5, sku: "A1" });
    const p2 = await Product.create({ name: "B", category: "Books", priceCents: 2500, stock: 5, sku: "B2" });

    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: p1._id.toString(), quantity: 2 });
    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: p2._id.toString(), quantity: 1 });

    const delRes = await request(app)
      .delete(`/api/cart/items/${p1._id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.items).toHaveLength(1);
    expect(delRes.body.subtotalCents).toBe(2500);
    expect(delRes.body.itemCount).toBe(1);

    const zeroPatch = await request(app)
      .patch(`/api/cart/items/${p2._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ quantity: 0 });
    expect(zeroPatch.status).toBe(200);
    expect(zeroPatch.body.items).toHaveLength(0);
    expect(zeroPatch.body.subtotalCents).toBe(0);
  });

  it("Prevents IDOR access to another user cart", async () => {
    const alice = await registerCustomer("alice@shopgrid.dev");
    const bob = await registerCustomer("bob@shopgrid.dev");
    const prod = await Product.create({
      name: "Headphones",
      category: "Electronics",
      priceCents: 15000,
      stock: 5,
      sku: "HP-1",
    });

    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ productId: prod._id.toString(), quantity: 1 });

    // Bob attempts to read/mutate Alice's cart by injecting Alice's userId
    const idorRead = await request(app)
      .get(`/api/cart?userId=${alice.userId}`)
      .set("Authorization", `Bearer ${bob.token}`);
    expect(idorRead.status).toBe(200);
    expect(idorRead.body.items).toHaveLength(0);

    const idorMutate = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${bob.token}`)
      .send({ userId: alice.userId, productId: prod._id.toString(), quantity: 1 });
    expect(idorMutate.status).toBe(200);

    const aliceCart = await request(app)
      .get("/api/cart")
      .set("Authorization", `Bearer ${alice.token}`);
    expect(aliceCart.body.items[0].quantity).toBe(1);
  });

  it("Handles concurrent add-to-cart requests without duplicating lines", async () => {
    const { token } = await registerCustomer();
    const prod = await Product.create({
      name: "USB Hub",
      category: "Electronics",
      priceCents: 3000,
      stock: 20,
      sku: "HUB-1",
    });

    await Promise.all([
      request(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${token}`)
        .send({ productId: prod._id.toString(), quantity: 1 }),
      request(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${token}`)
        .send({ productId: prod._id.toString(), quantity: 2 }),
      request(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${token}`)
        .send({ productId: prod._id.toString(), quantity: 1 }),
    ]);

    const cartRes = await request(app)
      .get("/api/cart")
      .set("Authorization", `Bearer ${token}`);
    expect(cartRes.body.items).toHaveLength(1);
    expect(cartRes.body.itemCount).toBe(4);
    expect(cartRes.body.subtotalCents).toBe(12000);
  });
});
