import mongoose from "mongoose";
import { Booking } from "../models/Booking.js";
import { Event } from "../models/Event.js";
import { PaymentTransaction } from "../models/PaymentTransaction.js";
import { AppError } from "../utils/appError.js";
import { mockPaymentGateway } from "../utils/mockPaymentGateway.js";
import { calculateRefundCents } from "./refundService.js";

function isTransientTxError(err) {
  return Boolean(
    err &&
      (err.code === 112 ||
        (typeof err.hasErrorLabel === "function" &&
          err.hasErrorLabel("TransientTransactionError")) ||
        (Array.isArray(err.errorLabels) &&
          err.errorLabels.includes("TransientTransactionError")))
  );
}

export async function runInTransaction(work, maxRetries = 6) {
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const session = await mongoose.startSession();
    try {
      session.startTransaction();
      const result = await work(session);
      await session.commitTransaction();
      return result;
    } catch (err) {
      if (session.inTransaction()) {
        await session.abortTransaction();
      }
      if (isTransientTxError(err) && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 8 + attempt * 8));
        continue;
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }
  throw new AppError(503, "Transaction conflict retries exhausted", "TX_CONFLICT");
}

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

  const cleanSeats = seats.map((s) => (typeof s === "string" ? s.trim() : "")).filter(Boolean);
  if (cleanSeats.length !== seats.length || new Set(cleanSeats).size !== cleanSeats.length) {
    throw new AppError(400, "Duplicate or malformed seat selection", "VALIDATION_ERROR");
  }

  if (idempotencyKey) {
    const existing = await Booking.findOne({ userId, idempotencyKey }).lean();
    if (existing) {
      return { booking: existing, deduplicated: true };
    }
  }

  try {
    return await runInTransaction(async (session) => {
      if (idempotencyKey) {
        const existingInTx = await Booking.findOne({ userId, idempotencyKey })
          .session(session)
          .lean();
        if (existingInTx) {
          return { booking: existingInTx, deduplicated: true };
        }
      }

      const eventMeta = await Event.findById(eventId).session(session).lean();
      if (!eventMeta) {
        throw new AppError(404, "Event not found", "EVENT_NOT_FOUND");
      }
      if (
        Array.isArray(eventMeta.seatLabels) &&
        eventMeta.seatLabels.length > 0 &&
        cleanSeats.some((label) => !eventMeta.seatLabels.includes(label))
      ) {
        throw new AppError(400, "Requested seat label does not exist for this event", "INVALID_SEAT");
      }

      const updatedEvent = await Event.findOneAndUpdate(
        {
          _id: eventId,
          status: "ACTIVE",
          availableSeats: { $gte: cleanSeats.length },
          takenSeats: { $nin: cleanSeats },
        },
        {
          $inc: { availableSeats: -cleanSeats.length },
          $push: { takenSeats: { $each: cleanSeats } },
        },
        { new: true, session }
      );

      if (!updatedEvent) {
        throw new AppError(
          409,
          "Selected seats are unavailable or insufficient inventory",
          "SEAT_CONFLICT"
        );
      }

      const totalCents = updatedEvent.priceCents * cleanSeats.length;
      const [booking] = await Booking.create(
        [
          {
            userId,
            eventId,
            seats: cleanSeats,
            quantity: cleanSeats.length,
            totalCents,
            status: "PENDING",
            paymentStatus: "UNPAID",
            idempotencyKey: idempotencyKey || null,
          },
        ],
        { session }
      );

      if (_testHooks?.beforeCommit) {
        await _testHooks.beforeCommit(session);
      }

      if (confirmImmediately && paymentToken) {
        let chargeResult;
        try {
          chargeResult = await mockPaymentGateway.charge({
            amountCents: totalCents,
            currency: updatedEvent.currency,
            paymentToken,
            idempotencyKey: idempotencyKey || booking._id.toString(),
          });
        } catch (payErr) {
          throw new AppError(
            payErr.statusCode || 402,
            payErr.message || "Payment authorization declined",
            payErr.code || "PAYMENT_FAILED"
          );
        }

        await PaymentTransaction.create(
          [
            {
              bookingId: booking._id,
              userId,
              amountCents: totalCents,
              currency: updatedEvent.currency,
              paymentToken,
              providerTxId: chargeResult.providerTxId,
              idempotencyKey: idempotencyKey || booking._id.toString(),
              status: "SUCCEEDED",
            },
          ],
          { session }
        );

        booking.status = "CONFIRMED";
        booking.paymentStatus = "SUCCEEDED";
        await booking.save({ session });
      }

      return { booking: booking.toObject(), deduplicated: false };
    });
  } catch (err) {
    if (err && err.code === 11000 && idempotencyKey) {
      const existing = await Booking.findOne({ userId, idempotencyKey }).lean();
      if (existing) {
        return { booking: existing, deduplicated: true };
      }
    }
    throw err;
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

  return runInTransaction(async (session) => {
    const booking = await Booking.findById(bookingId).session(session);
    if (!booking) {
      throw new AppError(404, "Booking not found", "BOOKING_NOT_FOUND");
    }
    if (String(booking.userId) !== String(userId)) {
      throw new AppError(403, "Forbidden: cannot cancel another user's booking", "FORBIDDEN");
    }
    if (booking.status === "CANCELLED") {
      throw new AppError(409, "Booking is already cancelled", "ALREADY_CANCELLED");
    }

    const event = await Event.findById(booking.eventId).session(session);
    if (!event) {
      throw new AppError(404, "Associated event not found", "EVENT_NOT_FOUND");
    }

    await Event.updateOne(
      { _id: booking.eventId },
      {
        $inc: { availableSeats: booking.quantity },
        $pullAll: { takenSeats: booking.seats },
      },
      { session }
    );

    let refundCents = 0;
    if (booking.paymentStatus === "SUCCEEDED") {
      refundCents = calculateRefundCents(booking.totalCents, event.eventDate, now);
      if (refundCents > 0) {
        const tx = await PaymentTransaction.findOne({
          bookingId: booking._id,
          status: "SUCCEEDED",
        }).session(session);
        if (tx) {
          const rf = await mockPaymentGateway.refund({
            providerTxId: tx.providerTxId,
            amountCents: refundCents,
          });
          tx.refundedCents = refundCents;
          tx.providerRefundId = rf.providerRefundId;
          tx.status = "REFUNDED";
          await tx.save({ session });
        }
      }
    }

    booking.status = "CANCELLED";
    if (refundCents > 0) {
      booking.paymentStatus = "REFUNDED";
    }
    await booking.save({ session });

    if (_testHooks?.beforeCommit) {
      await _testHooks.beforeCommit(session);
    }

    return {
      booking: booking.toObject(),
      refundCents,
    };
  });
}
