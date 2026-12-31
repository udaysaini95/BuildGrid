import mongoose from "mongoose";
import { Booking } from "../models/Booking.js";
import { PaymentTransaction } from "../models/PaymentTransaction.js";
import { AppError } from "../utils/appError.js";
import { mockPaymentGateway } from "../utils/mockPaymentGateway.js";

export async function initiatePayment({ userId, bookingId, idempotencyKey }) {
  if (!mongoose.isValidObjectId(bookingId)) {
    throw new AppError(400, "Invalid booking ID", "INVALID_ID");
  }
  if (!idempotencyKey || typeof idempotencyKey !== "string") {
    throw new AppError(400, "idempotencyKey is required", "VALIDATION_ERROR");
  }

  // BUG: Does not verify ownership or guard against already CONFIRMED / CANCELLED bookings
  const booking = await Booking.findById(bookingId);
  if (!booking) {
    throw new AppError(404, "Booking not found", "BOOKING_NOT_FOUND");
  }

  const tx = await PaymentTransaction.create({
    bookingId: booking._id,
    userId,
    amountCents: booking.totalCents,
    currency: "USD",
    idempotencyKey,
    status: "PENDING",
  });

  return { transaction: tx.toObject(), deduplicated: false };
}

export async function confirmPayment({
  userId,
  bookingId,
  idempotencyKey,
  paymentToken,
  maxRetries = 2,
}) {
  if (!mongoose.isValidObjectId(bookingId)) {
    throw new AppError(400, "Invalid booking ID", "INVALID_ID");
  }
  if (!idempotencyKey || typeof idempotencyKey !== "string") {
    throw new AppError(400, "idempotencyKey is required", "VALIDATION_ERROR");
  }

  void maxRetries;

  const booking = await Booking.findById(bookingId);
  if (!booking) {
    throw new AppError(404, "Booking not found", "BOOKING_NOT_FOUND");
  }

  // BUG 1: Missing ownership check (booking.userId !== userId) and booking status guard!
  // BUG 2: Does not check or acquire idempotency lock, so concurrent retries double-charge!
  // BUG 3: Does not retry transient 503 gateway errors or synchronize booking.status on decline!
  const gatewayRes = await mockPaymentGateway.charge({
    amountCents: booking.totalCents,
    currency: "USD",
    paymentToken,
    idempotencyKey,
  });

  const tx = await PaymentTransaction.create({
    bookingId: booking._id,
    userId,
    amountCents: booking.totalCents,
    paymentToken,
    providerTxId: gatewayRes.providerTxId,
    idempotencyKey: `${idempotencyKey}-${Math.random()}`,
    status: "SUCCEEDED",
  });

  return {
    transaction: tx.toObject(),
    booking: booking.toObject(),
    deduplicated: false,
  };
}
