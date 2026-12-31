import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../backend/app.js";
import { Product } from "../backend/models/Product.js";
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
  await Product.insertMany([
    {
      name: "Mechanical Keyboard Pro",
      description: "Tactile aluminum switch keyboard",
      category: "Electronics",
      priceCents: 10000,
      stock: 5,
      sku: "KB-1",
    },
    {
      name: "USB-C Dock (Gen 2)",
      description: "Multiport hub for laptops",
      category: "Electronics",
      priceCents: 5000,
      stock: 10,
      sku: "DK-2",
    },
    {
      name: "Keyboard Desk Mat",
      description: "Waterproof stitched mat",
      category: "Accessories",
      priceCents: 2500,
      stock: 12,
      sku: "MT-3",
    },
    {
      name: "Ergonomic Mouse",
      description: "Precision optical sensor",
      category: "Electronics",
      priceCents: 5000,
      stock: 8,
      sku: "MS-4",
    },
    {
      name: "Laptop Stand Lite",
      description: "Foldable aluminum riser",
      category: "Accessories",
      priceCents: 5000,
      stock: 7,
      sku: "LS-5",
    },
    {
      name: "System Architecture Guide",
      description: "Hardcover technical book",
      category: "Books",
      priceCents: 5000,
      stock: 4,
      sku: "BK-6",
    },
  ]);
});

describe("ShopGrid Product Catalog, Search & Aggregation", () => {
  it("Searches products with case-insensitive partial match", async () => {
    const res = await request(app).get("/api/products?q=keyboard");
    expect(res.status).toBe(200);
    const names = res.body.items.map((p) => p.name);
    expect(names).toContain("Mechanical Keyboard Pro");
    expect(names).toContain("Keyboard Desk Mat");
  });

  it("Escapes regex metacharacters cleanly in product search", async () => {
    const res = await request(app).get("/api/products?q=(Gen%202)");
    expect(res.status).toBe(200);
    expect(res.body.items.map((p) => p.name)).toEqual(["USB-C Dock (Gen 2)"]);
  });

  it("Combines text search with category filter using $and", async () => {
    const res = await request(app).get("/api/products?q=keyboard&category=Electronics");
    expect(res.status).toBe(200);
    expect(res.body.items.map((p) => p.name)).toEqual(["Mechanical Keyboard Pro"]);
  });

  it("Filters products by minPrice and maxPrice bounds", async () => {
    const res = await request(app).get("/api/products?minPrice=3000&maxPrice=9000");
    expect(res.status).toBe(200);
    expect(res.body.items.every((p) => p.priceCents >= 3000 && p.priceCents <= 9000)).toBe(true);
    expect(res.body.total).toBe(4);

    const invalid = await request(app).get("/api/products?minPrice=9000&maxPrice=3000");
    expect(invalid.status).toBe(400);
  });

  it("Paginates with stable sort tie-breaker without duplicate products", async () => {
    // 4 products share priceCents = 5000; paging limit=2 across pages 1..3 must return zero duplicates
    const p1 = await request(app).get("/api/products?page=1&limit=2");
    const p2 = await request(app).get("/api/products?page=2&limit=2");
    const p3 = await request(app).get("/api/products?page=3&limit=2");

    const allIds = [...p1.body.items, ...p2.body.items, ...p3.body.items].map((p) =>
      String(p._id)
    );
    expect(allIds).toHaveLength(6);
    expect(new Set(allIds).size).toBe(6);
  });

  it("Aggregates product counts and stock value per category", async () => {
    const res = await request(app).get("/api/products/stats");
    expect(res.status).toBe(200);
    expect(res.body.categories.length).toBe(3);

    const electronics = res.body.categories.find((c) => c.category === "Electronics");
    expect(electronics).toBeTruthy();
    expect(electronics.productCount).toBe(3);
    expect(electronics.totalStock).toBe(23);
  });
});
