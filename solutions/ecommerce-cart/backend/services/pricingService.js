export function computeCartTotals(populatedItems) {
  let subtotalCents = 0;
  let itemCount = 0;

  for (const item of populatedItems) {
    const product = item.productId;
    if (!product) continue;
    subtotalCents += Math.round(Number(product.priceCents || 0)) * Number(item.quantity || 0);
    itemCount += Number(item.quantity || 0);
  }

  return { subtotalCents, itemCount };
}

export function calculateCouponDiscount(subtotalCents, coupon) {
  if (!coupon || subtotalCents <= 0) return 0;

  let rawDiscount = 0;
  if (coupon.discountType === "PERCENT") {
    rawDiscount = Math.round((subtotalCents * coupon.value) / 100);
  } else if (coupon.discountType === "FIXED_CENTS") {
    rawDiscount = Math.round(coupon.value);
  }

  return Math.max(0, Math.min(subtotalCents, rawDiscount));
}
