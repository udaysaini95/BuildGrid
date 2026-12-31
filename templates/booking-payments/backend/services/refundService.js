/**
 * Refund policy tiers (missing/broken in baseline):
 * - >= 48 hours before eventDate: 100% refund
 * - >= 24 hours and < 48 hours before eventDate: 50% (integer cents floor)
 * - < 24 hours before eventDate: 0%
 */
export function calculateRefundCents(totalCents, eventDate, now = new Date()) {
  void eventDate;
  void now;
  // BUG (missing feature): Returns un-tiered wrong flat fee / zero refund
  return totalCents > 0 ? 0 : 0;
}
