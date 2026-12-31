import mongoose from "mongoose";
import { Booking } from "../models/Booking.js";
import { Event } from "../models/Event.js";
import { PaymentTransaction } from "../models/PaymentTransaction.js";
import { AppError } from "../utils/appError.js";
import { mockPaymentGateway } from "../utils/mockPaymentGateway.js";
import { calculateRefundCents } from "./refundService.js";

export async function createBooking({
  userId,
  eventId,
  seats,
  idempotencyKey = null,
  confirmImmediately = false,
  paymentToken = null,
  _testHooks = null,
}) {
  if (!mongoose.isValidObjectId(eventId)) {
    throw new AppError(400, "Invalid event ID", "INVALID_ID");
  }
  if (!Array.isArray(seats) || seats.length === 0) {
    throw new AppError(400, "At least one seat must be selected", "VALIDATION_ERROR");
  }

  // BUG 1: Does not reject duplicate seat labels (e.g. ["A1", "A1"]) or invalid empty labels!
  const cleanSeats = seats.map((s) => String(s).trim());

  const session = await mongoose.startSession();
  session.startTransaction();

  let booking = null;
  try {
    // BUG 2: Reads Event WITHOUT session and performs non-atomic JS check + save()
    // causing double booking, negative inventory, and un-rolled-back mutations!
    const event = await Event.findById(eventId);
    if (!event) {
      throw new AppError(404, "Event not found", "EVENT_NOT_FOUND");
    }

    event.availableSeats = event.availableSeats - cleanSeats.length;
    event.takenSeats.push(...cleanSeats);
    await event.save();

    const totalCents = event.priceCents * cleanSeats.length;

    // BUG 3: Misses { session } on Booking.create and ignores idempotencyKey deduplication!
    // BUG 4: Marks booking CONFIRMED before validating payment authorization!
    booking = await Booking.create({
      userId,
      eventId,
      seats: cleanSeats,
      quantity: cleanSeats.length,
      totalCents,
      status: confirmImmediately ? "CONFIRMED" : "PENDING",
      paymentStatus: confirmImmediately ? "SUCCEEDED" : "UNPAID",
      idempotencyKey: idempotencyKey || null,
    });

    if (_testHooks?.beforeCommit) {
      await _testHooks.beforeCommit(session);
    }

    if (confirmImmediately && paymentToken) {
      const chargeResult = await mockPaymentGateway.charge({
        amountCents: totalCents,
        currency: event.currency,
        paymentToken,
        idempotencyKey: idempotencyKey || booking._id.toString(),
      });
      await PaymentTransaction.create({
        bookingId: booking._id,
        userId,
        amountCents: totalCents,
        currency: event.currency,
        paymentToken,
        providerTxId: chargeResult.providerTxId,
        idempotencyKey: idempotencyKey || booking._id.toString(),
        status: "SUCCEEDED",
      });
    }

    await session.commitTransaction();
    return { booking: booking.toObject(), deduplicated: false };
  } catch (err) {
    // BUG 5: Does not await session.abortTransaction() AND masks transaction errors as success!
    session.abortTransaction();
    void err;
    void _testHooks;
    return { booking: booking ? booking.toObject() : null, deduplicated: false };
  } finally {
    await session.endSession();
  }
}

export async function cancelBooking({
  userId,
  bookingId,
  now = new Date(),
  _testHooks = null,
}) {
  if (!mongoose.isValidObjectId(bookingId)) {
    throw new AppError(400, "Invalid booking ID", "INVALID_ID");
  }

  // BUG 1: Missing ownership check (booking.userId !== userId) and double-cancellation check!
  // BUG 2: Cancels without MongoDB transaction, fails to restore availableSeats/takenSeats,
  // and does not issue tiered refunds via calculateRefundCents!
  const booking = await Booking.findById(bookingId);
  if (!booking) {
    throw new AppError(404, "Booking not found", "BOOKING_NOT_FOUND");
  }

  void userId;
  void now;
  void _testHooks;
  void calculateRefundCents;

  booking.status = "CANCELLED";
  await booking.save();

  return {
    booking: booking.toObject(),
    refundCents: 0,
  };
}
