import mongoose from "mongoose";
import { Booking } from "../models/Booking.js";
import { PaymentTransaction } from "../models/PaymentTransaction.js";
import { AppError } from "../utils/appError.js";
import { mockPaymentGateway } from "../utils/mockPaymentGateway.js";
import { runInTransaction } from "./bookingService.js";

async function waitForSettledTransaction(userId, idempotencyKey, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const tx = await PaymentTransaction.findOne({ userId, idempotencyKey }).lean();
    if (tx && tx.status !== "PENDING") {
      return tx;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  return PaymentTransaction.findOne({ userId, idempotencyKey }).lean();
}

export async function initiatePayment({ userId, bookingId, idempotencyKey }) {
  if (!mongoose.isValidObjectId(bookingId)) {
    throw new AppError(400, "Invalid booking ID", "INVALID_ID");
  }
  if (!idempotencyKey || typeof idempotencyKey !== "string") {
    throw new AppError(400, "idempotencyKey is required", "VALIDATION_ERROR");
  }

  const booking = await Booking.findById(bookingId).lean();
  if (!booking) {
    throw new AppError(404, "Booking not found", "BOOKING_NOT_FOUND");
  }
  if (String(booking.userId) !== String(userId)) {
    throw new AppError(403, "Forbidden: booking belongs to another user", "FORBIDDEN");
  }
  if (booking.status === "CONFIRMED" || booking.status === "CANCELLED") {
    throw new AppError(409, `Booking cannot accept payments in state ${booking.status}`, "INVALID_STATE");
  }

  const existing = await PaymentTransaction.findOne({ userId, idempotencyKey }).lean();
  if (existing) {
    return { transaction: existing, deduplicated: true };
  }

  try {
    const tx = await PaymentTransaction.create({
      bookingId: booking._id,
      userId,
      amountCents: booking.totalCents,
      currency: "USD",
      idempotencyKey,
      status: "PENDING",
    });
    return { transaction: tx.toObject(), deduplicated: false };
  } catch (err) {
    if (err && err.code === 11000) {
      const dup = await PaymentTransaction.findOne({ userId, idempotencyKey }).lean();
      if (dup) return { transaction: dup, deduplicated: true };
    }
    throw err;
  }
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

  const booking = await Booking.findById(bookingId).lean();
  if (!booking) {
    throw new AppError(404, "Booking not found", "BOOKING_NOT_FOUND");
  }
  if (String(booking.userId) !== String(userId)) {
    throw new AppError(403, "Forbidden: cannot pay for another user's booking", "FORBIDDEN");
  }

  const existingTx = await PaymentTransaction.findOne({ userId, idempotencyKey }).lean();
  if (existingTx) {
    if (existingTx.status === "SUCCEEDED") {
      return { transaction: existingTx, booking, deduplicated: true };
    }
    if (existingTx.status === "FAILED") {
      throw new AppError(402, existingTx.failureReason || "Card declined", "CARD_DECLINED");
    }
    // Wait briefly if another request already initiated PENDING state with this key via initiatePayment
    if (existingTx.paymentToken) {
      const settled = await waitForSettledTransaction(userId, idempotencyKey);
      if (settled && settled.status === "SUCCEEDED") {
        const latestBooking = await Booking.findById(bookingId).lean();
        return { transaction: settled, booking: latestBooking, deduplicated: true };
      }
      if (settled && settled.status === "FAILED") {
        throw new AppError(402, settled.failureReason || "Card declined", "CARD_DECLINED");
      }
    }
  }

  if (booking.status === "CONFIRMED" || booking.status === "CANCELLED") {
    throw new AppError(409, `Booking is already ${booking.status}`, "INVALID_STATE");
  }

  // Acquire processing lock for this idempotencyKey atomically
  let txDoc = null;
  let acquiredLeaderLock = false;

  try {
    txDoc = await PaymentTransaction.findOneAndUpdate(
      { userId, idempotencyKey, status: "PENDING", paymentToken: null },
      { $set: { paymentToken: paymentToken || "tok_visa" } },
      { new: true }
    );

    if (txDoc) {
      acquiredLeaderLock = true;
    } else if (!existingTx) {
      txDoc = await PaymentTransaction.create({
        bookingId: booking._id,
        userId,
        amountCents: booking.totalCents,
        currency: "USD",
        paymentToken: paymentToken || "tok_visa",
        idempotencyKey,
        status: "PENDING",
      });
      acquiredLeaderLock = true;
    }
  } catch (err) {
    if (!(err && err.code === 11000)) {
      throw err;
    }
  }

  if (!acquiredLeaderLock) {
    const settled = await waitForSettledTransaction(userId, idempotencyKey);
    if (settled && settled.status === "SUCCEEDED") {
      const latestBooking = await Booking.findById(bookingId).lean();
      return { transaction: settled, booking: latestBooking, deduplicated: true };
    }
    throw new AppError(
      402,
      settled?.failureReason || "Payment declined",
      "CARD_DECLINED"
    );
  }

  let gatewayRes = null;
  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      gatewayRes = await mockPaymentGateway.charge({
        amountCents: booking.totalCents,
        currency: "USD",
        paymentToken,
        idempotencyKey,
      });
      lastError = null;
      break;
    } catch (err) {
      lastError = err;
      if (!err.retryable || attempt >= maxRetries) {
        break;
      }
      await new Promise((r) => setTimeout(r, 10 * (attempt + 1)));
    }
  }

  if (lastError || !gatewayRes) {
    await runInTransaction(async (session) => {
      await PaymentTransaction.updateOne(
        { _id: txDoc._id },
        {
          $set: {
            status: "FAILED",
            failureReason: lastError?.message || "Payment failed",
          },
        },
        { session }
      );
      await Booking.updateOne(
        { _id: booking._id, status: "PENDING" },
        { $set: { paymentStatus: "FAILED" } },
        { session }
      );
    });

    throw new AppError(
      lastError?.statusCode || 402,
      lastError?.message || "Payment failed",
      lastError?.code || "PAYMENT_FAILED"
    );
  }

  return runInTransaction(async (session) => {
    const updatedTx = await PaymentTransaction.findByIdAndUpdate(
      txDoc._id,
      {
        $set: {
          status: "SUCCEEDED",
          providerTxId: gatewayRes.providerTxId,
        },
      },
      { new: true, session }
    ).lean();

    const updatedBooking = await Booking.findByIdAndUpdate(
      booking._id,
      {
        $set: {
          status: "CONFIRMED",
          paymentStatus: "SUCCEEDED",
        },
      },
      { new: true, session }
    ).lean();

    return {
      transaction: updatedTx,
      booking: updatedBooking,
      deduplicated: false,
    };
  });
}
