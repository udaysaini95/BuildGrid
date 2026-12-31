export function calculateRefundCents(totalCents, eventDate, now = new Date()) {
  if (!Number.isFinite(totalCents) || totalCents <= 0) {
    return 0;
  }
  const eventMs = new Date(eventDate).getTime();
  const nowMs = new Date(now).getTime();
  const hoursRemaining = (eventMs - nowMs) / (1000 * 60 * 60);

  if (hoursRemaining >= 48) {
    return Math.round(totalCents);
  }
  if (hoursRemaining >= 24) {
    return Math.floor(totalCents / 2);
  }
  return 0;
}
