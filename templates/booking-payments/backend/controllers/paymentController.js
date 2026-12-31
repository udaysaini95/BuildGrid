import { confirmPayment, initiatePayment } from "../services/paymentService.js";

export async function initiatePaymentHandler(req, res) {
  const { bookingId, idempotencyKey } = req.body ?? {};
  const headerKey = req.headers["idempotency-key"];
  const resolvedKey =
    typeof headerKey === "string" && headerKey.trim()
      ? headerKey.trim()
      : idempotencyKey;

  const result = await initiatePayment({
    userId: req.user.id,
    bookingId,
    idempotencyKey: resolvedKey,
  });

  return res.status(result.deduplicated ? 200 : 201).json(result);
}

export async function confirmPaymentHandler(req, res) {
  const { bookingId, idempotencyKey, paymentToken, maxRetries } = req.body ?? {};
  const headerKey = req.headers["idempotency-key"];
  const resolvedKey =
    typeof headerKey === "string" && headerKey.trim()
      ? headerKey.trim()
      : idempotencyKey;

  const result = await confirmPayment({
    userId: req.user.id,
    bookingId,
    idempotencyKey: resolvedKey,
    paymentToken,
    maxRetries,
  });

  return res.status(200).json(result);
}
