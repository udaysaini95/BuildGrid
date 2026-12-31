import { Cart } from "../models/Cart.js";
import { Coupon } from "../models/Coupon.js";
import { Order } from "../models/Order.js";
import { Product } from "../models/Product.js";
import { calculateCouponDiscount } from "../services/pricingService.js";
import { AppError } from "../utils/appError.js";

export async function checkout(req, res) {
  const userId = req.user.id;
  const { couponCode, clientTotalCents } = req.body ?? {};

  const cart = await Cart.findOne({ userId }).populate("items.productId");
  if (!cart || cart.items.length === 0) {
    throw new AppError(400, "Cart is empty", "EMPTY_CART");
  }

  let subtotalCents = 0;
  const orderItems = [];
  for (const item of cart.items) {
    const product = item.productId;
    if (!product) continue;
    subtotalCents += product.priceCents * item.quantity;
    orderItems.push({
      productId: product._id,
      name: product.name,
      unitPriceCents: product.priceCents,
      quantity: item.quantity,
    });
  }

  // BUG 1: Trusts client-supplied total instead of computing authoritative server total!
  const effectiveSubtotal =
    typeof clientTotalCents === "number" ? clientTotalCents : subtotalCents;

  let discountCents = 0;
  let appliedCode = null;
  if (typeof couponCode === "string" && couponCode.trim()) {
    const coupon = await Coupon.findOne({ code: couponCode.trim().toUpperCase() });
    if (!coupon) {
      throw new AppError(400, "Invalid coupon code", "INVALID_COUPON");
    }
    // BUG 2: Skips active/expiry/minSubtotal check and never records or enforces single-use per user!
    discountCents = calculateCouponDiscount(effectiveSubtotal, coupon);
    appliedCode = coupon.code;
  }

  // BUG 3: Non-atomic read-modify-write lets concurrent checkouts drive stock negative
  // and fails to roll back earlier items if a later item is out of stock!
  for (const item of orderItems) {
    const prod = await Product.findById(item.productId);
    if (!prod) {
      throw new AppError(404, "Product missing", "PRODUCT_NOT_FOUND");
    }
    prod.stock -= item.quantity;
    await prod.save();
  }

  const totalCents = Math.max(0, effectiveSubtotal - discountCents);
  const order = await Order.create({
    userId,
    items: orderItems,
    subtotalCents: effectiveSubtotal,
    discountCents,
    totalCents,
    couponCode: appliedCode,
  });

  cart.items = [];
  await cart.save();

  return res.status(201).json({ order });
}

export async function listUserOrders(req, res) {
  const orders = await Order.find({ userId: req.user.id })
    .sort({ createdAt: -1, _id: -1 })
    .lean();
  return res.status(200).json({ orders });
}
