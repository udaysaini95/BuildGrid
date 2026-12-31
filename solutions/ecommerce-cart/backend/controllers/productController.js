import mongoose from "mongoose";
import { Product } from "../models/Product.js";
import { AppError } from "../utils/appError.js";
import { escapeRegex } from "../utils/escapeRegex.js";

export async function listProducts(req, res) {
  const { q, category, minPrice, maxPrice, sortBy } = req.query;
  const page = Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);
  const limit = Math.min(50, Math.max(1, Number.parseInt(String(req.query.limit || "10"), 10) || 10));

  const conditions = [{ active: true }];

  if (typeof q === "string" && q.trim()) {
    const regex = new RegExp(escapeRegex(q.trim()), "i");
    conditions.push({ $or: [{ name: regex }, { description: regex }] });
  }

  if (typeof category === "string" && category.trim()) {
    conditions.push({ category: category.trim() });
  }

  let parsedMin = null;
  let parsedMax = null;

  if (minPrice !== undefined && String(minPrice).trim() !== "") {
    parsedMin = Number(minPrice);
    if (!Number.isFinite(parsedMin) || parsedMin < 0) {
      throw new AppError(400, "Invalid minPrice parameter", "VALIDATION_ERROR");
    }
  }
  if (maxPrice !== undefined && String(maxPrice).trim() !== "") {
    parsedMax = Number(maxPrice);
    if (!Number.isFinite(parsedMax) || parsedMax < 0) {
      throw new AppError(400, "Invalid maxPrice parameter", "VALIDATION_ERROR");
    }
  }
  if (parsedMin !== null && parsedMax !== null && parsedMin > parsedMax) {
    throw new AppError(400, "minPrice cannot exceed maxPrice", "VALIDATION_ERROR");
  }

  if (parsedMin !== null || parsedMax !== null) {
    const priceRange = {};
    if (parsedMin !== null) priceRange.$gte = parsedMin;
    if (parsedMax !== null) priceRange.$lte = parsedMax;
    conditions.push({ priceCents: priceRange });
  }

  const filter = conditions.length === 1 ? conditions[0] : { $and: conditions };
  const sort =
    sortBy === "price_desc"
      ? { priceCents: -1, _id: 1 }
      : { priceCents: 1, _id: 1 };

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
  const categories = await Product.aggregate([
    { $match: { active: true } },
    {
      $group: {
        _id: "$category",
        productCount: { $sum: 1 },
        totalStock: { $sum: "$stock" },
        avgPriceCents: { $avg: "$priceCents" },
      },
    },
    {
      $project: {
        _id: 0,
        category: "$_id",
        productCount: 1,
        totalStock: 1,
        avgPriceCents: { $round: ["$avgPriceCents", 0] },
      },
    },
    { $sort: { category: 1 } },
  ]);

  return res.status(200).json({ categories });
}
