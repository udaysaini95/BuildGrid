import bcrypt from "bcryptjs";
import { Cart } from "./models/Cart.js";
import { Coupon } from "./models/Coupon.js";
import { Order } from "./models/Order.js";
import { Product } from "./models/Product.js";
import { User } from "./models/User.js";

export const SEED_PRODUCTS = [
  {
    name: "Mechanical Keyboard Pro",
    description: "Hot-swappable tactile switches with aluminum frame",
    category: "Electronics",
    priceCents: 12999,
    stock: 15,
    sku: "ELEC-KB-01",
  },
  {
    name: "Wireless Ergonomic Mouse",
    description: "Dual-mode Bluetooth mouse for all-day engineering",
    category: "Electronics",
    priceCents: 5999,
    stock: 20,
    sku: "ELEC-MS-02",
  },
  {
    name: "System Design Handbook",
    description: "Illustrated guide to distributed architectures and caching",
    category: "Books",
    priceCents: 4499,
    stock: 12,
    sku: "BOOK-SD-03",
  },
  {
    name: "USB-C Studio Dock (11-in-1)",
    description: "Dual 4K display hub with 100W power delivery",
    category: "Electronics",
    priceCents: 8999,
    stock: 8,
    sku: "ELEC-DK-04",
  },
  {
    name: "Insulated Developer Tumbler",
    description: "Matte black double-wall stainless desk mug",
    category: "Accessories",
    priceCents: 2499,
    stock: 25,
    sku: "ACC-TM-05",
  },
];

export async function connectPreviewDatabase(mongoUri) {
  await Product.base.connect(mongoUri);
}

export async function seedPreviewDatabase({ reset = false } = {}) {
  if (reset) {
    await Promise.all([
      Product.deleteMany({}),
      Coupon.deleteMany({}),
      Cart.deleteMany({}),
      Order.deleteMany({}),
      User.deleteMany({}),
    ]);
  }

  if ((await Product.countDocuments()) === 0) {
    await Product.insertMany(SEED_PRODUCTS);
  }
  if ((await Coupon.countDocuments()) === 0) {
    await Coupon.create({
      code: "SAVE10",
      discountType: "PERCENT",
      value: 10,
      minSubtotalCents: 5000,
      expiresAt: new Date(Date.now() + 30 * 86400 * 1000),
      active: true,
    });
  }
  if ((await User.countDocuments()) === 0) {
    await User.create({
      name: "Demo Shopper",
      email: "demo@shopgrid.local",
      passwordHash: await bcrypt.hash("DemoPass123!", 10),
    });
  }
  return { count: await Product.countDocuments() };
}
