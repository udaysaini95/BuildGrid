import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../backend/app.js";
import { Coupon } from "../backend/models/Coupon.js";
import { Product } from "../backend/models/Product.js";
import { clearTestDb, startTestDb, stopTestDb } from "./helpers/dbHelper.js";

const app = createApp();

async function registerBuyer(email = "checkout@shopgrid.dev") {
  const res = await request(app).post("/api/auth/register").send({
    name: "Buyer",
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

describe("ShopGrid Checkout, Coupons & Inventory Concurrency", () => {
  it("Ignores client total and calculates exact integer-cent subtotal from DB", async () => {
    const { token } = await registerBuyer();
    const p = await Product.create({
      name: "Monitor Stand",
      category: "Accessories",
      priceCents: 3333,
      stock: 10,
      sku: "STD-1",
    });

    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: p._id.toString(), quantity: 3 });

    const checkoutRes = await request(app)
      .post("/api/checkout")
      .set("Authorization", `Bearer ${token}`)
      .send({ clientTotalCents: 1 });

    expect(checkoutRes.status).toBe(201);
    expect(checkoutRes.body.order.subtotalCents).toBe(9999);
    expect(checkoutRes.body.order.totalCents).toBe(9999);
  });

  it("Applies percentage and fixed coupon discounts accurately", async () => {
    const b1 = await registerBuyer("b1@shopgrid.dev");
    const b2 = await registerBuyer("b2@shopgrid.dev");
    const p = await Product.create({
      name: "Keyboard",
      category: "Electronics",
      priceCents: 3335,
      stock: 10,
      sku: "KB-PCT",
    });

    await Coupon.create([
      {
        code: "TENOFF",
        discountType: "PERCENT",
        value: 10,
        minSubtotalCents: 1000,
        expiresAt: new Date(Date.now() + 86400 * 1000),
      },
      {
        code: "HUGEFIXED",
        discountType: "FIXED_CENTS",
        value: 99999,
        minSubtotalCents: 1000,
        expiresAt: new Date(Date.now() + 86400 * 1000),
      },
    ]);

    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${b1.token}`)
      .send({ productId: p._id.toString(), quantity: 1 });

    const r1 = await request(app)
      .post("/api/checkout")
      .set("Authorization", `Bearer ${b1.token}`)
      .send({ couponCode: "tenoff" });
    expect(r1.status).toBe(201);
    // 10% of 3335 = 333.5 -> integer cents rounded cleanly (334), leaving total 3001
    expect(Number.isInteger(r1.body.order.discountCents)).toBe(true);
    expect(r1.body.order.discountCents).toBe(334);
    expect(r1.body.order.totalCents).toBe(3001);

    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${b2.token}`)
      .send({ productId: p._id.toString(), quantity: 1 });

    const r2 = await request(app)
      .post("/api/checkout")
      .set("Authorization", `Bearer ${b2.token}`)
      .send({ couponCode: "HUGEFIXED" });
    expect(r2.status).toBe(201);
    expect(r2.body.order.discountCents).toBe(3335);
    expect(r2.body.order.totalCents).toBe(0);
  });

  it("Rejects expired, inactive, or under-minimum coupons with 400", async () => {
    const { token } = await registerBuyer();
    const p = await Product.create({
      name: "Cable",
      category: "Accessories",
      priceCents: 1500,
      stock: 10,
      sku: "CAB-C",
    });

    await Coupon.create([
      {
        code: "EXPIRED",
        discountType: "PERCENT",
        value: 20,
        expiresAt: new Date(Date.now() - 86400 * 1000),
      },
      {
        code: "DISABLED",
        discountType: "PERCENT",
        value: 20,
        active: false,
        expiresAt: new Date(Date.now() + 86400 * 1000),
      },
      {
        code: "MIN5000",
        discountType: "FIXED_CENTS",
        value: 500,
        minSubtotalCents: 5000,
        expiresAt: new Date(Date.now() + 86400 * 1000),
      },
    ]);

    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: p._id.toString(), quantity: 1 });

    for (const code of ["EXPIRED", "DISABLED", "MIN5000"]) {
      const res = await request(app)
        .post("/api/checkout")
        .set("Authorization", `Bearer ${token}`)
        .send({ couponCode: code });
      expect(res.status).toBe(400);
    }
  });

  it("Prevents single-use coupon reuse by the same user", async () => {
    const { token } = await registerBuyer();
    const p = await Product.create({
      name: "Mouse",
      category: "Electronics",
      priceCents: 5000,
      stock: 10,
      sku: "MS-ONCE",
    });
    await Coupon.create({
      code: "ONCE20",
      discountType: "PERCENT",
      value: 20,
      expiresAt: new Date(Date.now() + 86400 * 1000),
    });

    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: p._id.toString(), quantity: 1 });
    const first = await request(app)
      .post("/api/checkout")
      .set("Authorization", `Bearer ${token}`)
      .send({ couponCode: "ONCE20" });
    expect(first.status).toBe(201);

    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ productId: p._id.toString(), quantity: 1 });
    const reuse = await request(app)
      .post("/api/checkout")
      .set("Authorization", `Bearer ${token}`)
      .send({ couponCode: "ONCE20" });
    expect(reuse.status).toBe(409);
  });

  it("Prevents negative inventory under concurrent checkout requests", async () => {
    const buyers = await Promise.all([
      registerBuyer("c1@shopgrid.dev"),
      registerBuyer("c2@shopgrid.dev"),
      registerBuyer("c3@shopgrid.dev"),
      registerBuyer("c4@shopgrid.dev"),
    ]);
    const p = await Product.create({
      name: "Last Stock GPU",
      category: "Electronics",
      priceCents: 50000,
      stock: 1,
      sku: "GPU-LAST",
    });

    await Promise.all(
      buyers.map((b) =>
        request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${b.token}`)
          .send({ productId: p._id.toString(), quantity: 1 })
      )
    );

    const results = await Promise.all(
      buyers.map((b) =>
        request(app)
          .post("/api/checkout")
          .set("Authorization", `Bearer ${b.token}`)
          .send({})
      )
    );

    const successes = results.filter((r) => r.status === 201);
    const failures = results.filter((r) => r.status === 409);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(3);

    const finalProduct = await Product.findById(p._id).lean();
    expect(finalProduct.stock).toBe(0);
  });

  it("Rolls back earlier item stock if later item runs out of stock", async () => {
    const alice = await registerBuyer("alice-rb@shopgrid.dev");
    const bob = await registerBuyer("bob-rb@shopgrid.dev");

    const p1 = await Product.create({
      name: "First Item",
      category: "Books",
      priceCents: 2000,
      stock: 5,
      sku: "RB-1",
    });
    const p2 = await Product.create({
      name: "Second Scarce Item",
      category: "Books",
      priceCents: 3000,
      stock: 2,
      sku: "RB-2",
    });

    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ productId: p1._id.toString(), quantity: 2 });
    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ productId: p2._id.toString(), quantity: 2 });

    // Bob drains p2 stock before Alice checks out
    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${bob.token}`)
      .send({ productId: p2._id.toString(), quantity: 1 });
    const bobCheckout = await request(app)
      .post("/api/checkout")
      .set("Authorization", `Bearer ${bob.token}`)
      .send({});
    expect(bobCheckout.status).toBe(201);

    // Alice tries to buy 2 of p2 (only 1 left!) -> must fail 409 AND roll back p1 stock to 5!
    const aliceCheckout = await request(app)
      .post("/api/checkout")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({});
    expect(aliceCheckout.status).toBe(409);

    const afterP1 = await Product.findById(p1._id).lean();
    const afterP2 = await Product.findById(p2._id).lean();
    expect(afterP1.stock).toBe(5);
    expect(afterP2.stock).toBe(1);
  });
});
