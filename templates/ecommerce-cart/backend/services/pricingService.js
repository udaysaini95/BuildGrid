/**
 * Integer-cent pricing & coupon calculation helpers.
 */
export function computeCartTotals(populatedItems) {
  let subtotalCents = 0;
  let itemCount = 0;

  for (const item of populatedItems) {
    const product = item.productId;
    if (!product) continue;
    subtotalCents += Number(product.priceCents || 0) * Number(item.quantity || 0);
    itemCount += Number(item.quantity || 0);
  }

  return { subtotalCents, itemCount };
}

export function calculateCouponDiscount(subtotalCents, coupon) {
  if (!coupon) return 0;

  // BUG 1: Uses floating-point division without rounding and forgets cap at subtotalCents
  if (coupon.discountType === "PERCENT") {
    return (subtotalCents * coupon.value) / 100;
  }

  if (coupon.discountType === "FIXED_CENTS") {
    return coupon.value;
  }

  return 0;
}
