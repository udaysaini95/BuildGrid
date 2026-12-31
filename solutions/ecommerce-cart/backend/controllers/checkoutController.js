import { Cart } from "../models/Cart.js";
import { Coupon } from "../models/Coupon.js";
import { Order } from "../models/Order.js";
import { Product } from "../models/Product.js";
import { calculateCouponDiscount } from "../services/pricingService.js";
import { AppError } from "../utils/appError.js";

export async function checkout(req, res) {
  const userId = req.user.id;
  const { couponCode } = req.body ?? {};

  const cart = await Cart.findOne({ userId }).populate("items.productId");
  if (!cart || cart.items.length === 0) {
    throw new AppError(400, "Cart is empty", "EMPTY_CART");
  }

  let subtotalCents = 0;
  const orderItems = [];
  for (const item of cart.items) {
    const product = item.productId;
    if (!product || !product.active) {
      throw new AppError(404, "A product in your cart is no longer available", "PRODUCT_NOT_FOUND");
    }
    subtotalCents += product.priceCents * item.quantity;
    orderItems.push({
      productId: product._id,
      name: product.name,
      unitPriceCents: product.priceCents,
      quantity: item.quantity,
    });
  }

  let discountCents = 0;
  let claimedCoupon = null;
  if (typeof couponCode === "string" && couponCode.trim()) {
    const normalizedCode = couponCode.trim().toUpperCase();
    const coupon = await Coupon.findOne({ code: normalizedCode });
    const now = new Date();

    if (!coupon || !coupon.active || coupon.expiresAt <= now) {
      throw new AppError(400, "Coupon is invalid or expired", "INVALID_COUPON");
    }
    if (subtotalCents < coupon.minSubtotalCents) {
      throw new AppError(
        400,
        `Minimum order subtotal of ${coupon.minSubtotalCents} cents required`,
        "COUPON_MIN_SUBTOTAL"
      );
    }

    claimedCoupon = await Coupon.findOneAndUpdate(
      {
        _id: coupon._id,
        active: true,
        expiresAt: { $gt: now },
        usedBy: { $ne: userId },
      },
      { $addToSet: { usedBy: userId } },
      { new: true }
    );

    if (!claimedCoupon) {
      throw new AppError(409, "You have already redeemed this coupon", "COUPON_ALREADY_USED");
    }

    discountCents = calculateCouponDiscount(subtotalCents, claimedCoupon);
  }

  const decremented = [];
  try {
    for (const item of orderItems) {
      const updatedProd = await Product.findOneAndUpdate(
        { _id: item.productId, active: true, stock: { $gte: item.quantity } },
        { $inc: { stock: -item.quantity } },
        { new: true }
      );
      if (!updatedProd) {
        throw new AppError(
          409,
          `Insufficient stock for ${item.name}`,
          "INSUFFICIENT_STOCK"
        );
      }
      decremented.push(item);
    }
  } catch (err) {
    // Compensating rollback preserves exact stock and coupon eligibility if any item fails
    await Promise.all([
      ...decremented.map((item) =>
        Product.updateOne({ _id: item.productId }, { $inc: { stock: item.quantity } })
      ),
      ...(claimedCoupon
        ? [Coupon.updateOne({ _id: claimedCoupon._id }, { $pull: { usedBy: userId } })]
        : []),
    ]);
    throw err;
  }

  const totalCents = Math.max(0, subtotalCents - discountCents);
  const order = await Order.create({
    userId,
    items: orderItems,
    subtotalCents,
    discountCents,
    totalCents,
    couponCode: claimedCoupon ? claimedCoupon.code : null,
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
