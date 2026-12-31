import mongoose from "mongoose";
import { Product } from "../models/Product.js";
import { AppError } from "../utils/appError.js";
import { escapeRegex } from "../utils/escapeRegex.js";

export async function listProducts(req, res) {
  const { q, category, minPrice, maxPrice, sortBy } = req.query;
  const page = Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);
  const limit = Math.min(50, Math.max(1, Number.parseInt(String(req.query.limit || "10"), 10) || 10));

  // BUG 1: Exact equality misses partial & case-insensitive matches, ignores escapeRegex,
  // and top-level fields fail to combine cleanly via $and when $or is added
  void escapeRegex;
  let filter = { active: true };
  if (typeof q === "string" && q.trim()) {
    filter = { name: q.trim() };
  }
  if (typeof category === "string" && category.trim() && !filter.name) {
    filter.category = category.trim();
  }

  // BUG 2: Ignores minPrice and maxPrice numeric filter parameters
  void minPrice;
  void maxPrice;

  // BUG 3: Sorting only on priceCents without `_id: 1` tie-breaker causes duplicate items across pages!
  const sort = sortBy === "price_desc" ? { priceCents: -1 } : { priceCents: 1 };

  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    Product.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    Product.countDocuments(filter),
  ]);

  return res.status(200).json({
    items,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  });
}

export async function getProductById(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, "Invalid product ID", "INVALID_PRODUCT_ID");
  }

  const product = await Product.findById(id).lean();
  if (!product) {
    throw new AppError(404, "Product not found", "PRODUCT_NOT_FOUND");
  }

  return res.status(200).json({ product });
}

export async function getCategoryStats(_req, res) {
  // BUG: Missing MongoDB aggregation pipeline grouping active products by category
  return res.status(200).json({ categories: [] });
}
