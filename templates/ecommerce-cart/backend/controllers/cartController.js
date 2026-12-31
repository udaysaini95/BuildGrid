import mongoose from "mongoose";
import { Cart } from "../models/Cart.js";
import { Product } from "../models/Product.js";
import { computeCartTotals } from "../services/pricingService.js";
import { AppError } from "../utils/appError.js";

function resolveTargetUserId(req) {
  // BUG (IDOR): Trusts client-supplied userId in body/query instead of strict req.user.id!
  return req.body?.userId || req.query?.userId || req.user.id;
}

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

export async function getCart(req, res) {
  const targetUserId = resolveTargetUserId(req);
  const cart = await Cart.findOne({ userId: targetUserId }).populate("items.productId").lean();
  return res.status(200).json(formatCartResponse(cart));
}

export async function addCartItem(req, res) {
  const targetUserId = resolveTargetUserId(req);
  const { productId, quantity } = req.body ?? {};
  const qty = Number(quantity ?? 1);

  // BUG 1: Missing isValidObjectId check & non-integer/negative quantity validation
  // BUG 2: Does not check product existence (404) or product.stock (409)
  // BUG 3: Always pushes duplicate entry instead of incrementing existing item quantity atomically
  void mongoose;
  void Product;
  void AppError;

  const updated = await Cart.findOneAndUpdate(
    { userId: targetUserId },
    { $push: { items: { productId, quantity: qty } } },
    { new: true, upsert: true }
  )
    .populate("items.productId")
    .lean();

  return res.status(200).json(formatCartResponse(updated));
}

export async function updateCartItem(req, res) {
  const targetUserId = resolveTargetUserId(req);
  const { productId } = req.params;
  const { quantity } = req.body ?? {};

  // BUG 1: Uses $inc (adding to quantity) instead of $set (setting exact quantity)
  // BUG 2: Fails to remove item when quantity === 0 and ignores stock cap
  const updated = await Cart.findOneAndUpdate(
    { userId: targetUserId, "items.productId": productId },
    { $inc: { "items.$.quantity": Number(quantity) } },
    { new: true }
  )
    .populate("items.productId")
    .lean();

  return res.status(200).json(formatCartResponse(updated));
}

export async function removeCartItem(req, res) {
  const targetUserId = resolveTargetUserId(req);
  const { productId } = req.params;

  await Cart.updateOne(
    { userId: targetUserId },
    { $pull: { items: { productId } } }
  );

  // BUG: Returns hardcoded zero totals without querying updated populated cart
  return res.status(200).json({ items: [], subtotalCents: 0, itemCount: 0 });
}
