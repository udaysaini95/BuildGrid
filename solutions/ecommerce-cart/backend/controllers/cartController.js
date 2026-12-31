import mongoose from "mongoose";
import { Cart } from "../models/Cart.js";
import { Product } from "../models/Product.js";
import { computeCartTotals } from "../services/pricingService.js";
import { AppError } from "../utils/appError.js";

function formatCartResponse(cart) {
  if (!cart) {
    return { items: [], subtotalCents: 0, itemCount: 0 };
  }
  const items = (cart.items || []).map((entry) => ({
    productId: entry.productId?._id ? entry.productId._id.toString() : String(entry.productId),
    product: entry.productId?._id ? entry.productId : null,
    quantity: entry.quantity,
    lineTotalCents: (entry.productId?.priceCents || 0) * entry.quantity,
  }));
  const { subtotalCents, itemCount } = computeCartTotals(cart.items || []);
  return { items, subtotalCents, itemCount };
}

async function ensureUserCart(userId) {
  try {
    await Cart.updateOne(
      { userId },
      { $setOnInsert: { userId, items: [] } },
      { upsert: true }
    );
  } catch (err) {
    if (!err || err.code !== 11000) throw err;
  }
}

export async function getCart(req, res) {
  const cart = await Cart.findOne({ userId: req.user.id }).populate("items.productId").lean();
  return res.status(200).json(formatCartResponse(cart));
}

export async function addCartItem(req, res) {
  const userId = req.user.id;
  const { productId, quantity } = req.body ?? {};
  const qty = quantity === undefined ? 1 : Number(quantity);

  if (!mongoose.isValidObjectId(productId)) {
    throw new AppError(400, "Invalid product ID", "INVALID_PRODUCT_ID");
  }
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new AppError(400, "Quantity must be a positive integer", "INVALID_QUANTITY");
  }

  const product = await Product.findById(productId).lean();
  if (!product || !product.active) {
    throw new AppError(404, "Product not found", "PRODUCT_NOT_FOUND");
  }

  await ensureUserCart(userId);
  const pid = new mongoose.Types.ObjectId(productId);

  // Concurrent-safe upsert line: try $inc existing line, else conditional $push when absent
  let updated = await Cart.findOneAndUpdate(
    { userId, "items.productId": pid },
    { $inc: { "items.$.quantity": qty } },
    { new: true }
  );

  if (!updated) {
    updated = await Cart.findOneAndUpdate(
      { userId, "items.productId": { $ne: pid } },
      { $push: { items: { productId: pid, quantity: qty } } },
      { new: true }
    );
    if (!updated) {
      updated = await Cart.findOneAndUpdate(
        { userId, "items.productId": pid },
        { $inc: { "items.$.quantity": qty } },
        { new: true }
      );
    }
  }

  const line = updated?.items.find((entry) => entry.productId.toString() === pid.toString());
  if (line && line.quantity > product.stock) {
    if (line.quantity === qty) {
      await Cart.updateOne({ userId }, { $pull: { items: { productId: pid } } });
    } else {
      await Cart.updateOne(
        { userId, "items.productId": pid },
        { $inc: { "items.$.quantity": -qty } }
      );
    }
    throw new AppError(409, `Only ${product.stock} unit(s) available in stock`, "INSUFFICIENT_STOCK");
  }

  const populated = await Cart.findOne({ userId }).populate("items.productId").lean();
  return res.status(200).json(formatCartResponse(populated));
}

export async function updateCartItem(req, res) {
  const userId = req.user.id;
  const { productId } = req.params;
  const { quantity } = req.body ?? {};
  const qty = Number(quantity);

  if (!mongoose.isValidObjectId(productId)) {
    throw new AppError(400, "Invalid product ID", "INVALID_PRODUCT_ID");
  }
  if (!Number.isInteger(qty) || qty < 0) {
    throw new AppError(400, "Quantity must be an integer >= 0", "INVALID_QUANTITY");
  }

  if (qty === 0) {
    const afterPull = await Cart.findOneAndUpdate(
      { userId },
      { $pull: { items: { productId } } },
      { new: true }
    )
      .populate("items.productId")
      .lean();
    return res.status(200).json(formatCartResponse(afterPull));
  }

  const product = await Product.findById(productId).lean();
  if (!product || !product.active) {
    throw new AppError(404, "Product not found", "PRODUCT_NOT_FOUND");
  }
  if (qty > product.stock) {
    throw new AppError(409, `Only ${product.stock} unit(s) available in stock`, "INSUFFICIENT_STOCK");
  }

  const updated = await Cart.findOneAndUpdate(
    { userId, "items.productId": productId },
    { $set: { "items.$.quantity": qty } },
    { new: true }
  )
    .populate("items.productId")
    .lean();

  if (!updated) {
    throw new AppError(404, "Item not found in cart", "CART_ITEM_NOT_FOUND");
  }

  return res.status(200).json(formatCartResponse(updated));
}

export async function removeCartItem(req, res) {
  const userId = req.user.id;
  const { productId } = req.params;

  if (!mongoose.isValidObjectId(productId)) {
    throw new AppError(400, "Invalid product ID", "INVALID_PRODUCT_ID");
  }

  const updated = await Cart.findOneAndUpdate(
    { userId },
    { $pull: { items: { productId } } },
    { new: true }
  )
    .populate("items.productId")
    .lean();

  return res.status(200).json(formatCartResponse(updated));
}
