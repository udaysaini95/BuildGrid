import mongoose from "mongoose";
import { Booking } from "../models/Booking.js";
import { cancelBooking, createBooking } from "../services/bookingService.js";
import { AppError } from "../utils/appError.js";

export async function createBookingHandler(req, res) {
  const { eventId, seats, idempotencyKey, confirmImmediately, paymentToken } = req.body ?? {};
  const headerKey = req.headers["idempotency-key"];
  const resolvedKey =
    typeof headerKey === "string" && headerKey.trim()
      ? headerKey.trim()
      : typeof idempotencyKey === "string" && idempotencyKey.trim()
        ? idempotencyKey.trim()
        : null;

  const result = await createBooking({
    userId: req.user.id,
    eventId,
    seats,
    idempotencyKey: resolvedKey,
    confirmImmediately: Boolean(confirmImmediately),
    paymentToken,
  });

  return res.status(result.deduplicated ? 200 : 201).json(result);
}

export async function listMyBookings(req, res) {
  const bookings = await Booking.find({ userId: req.user.id })
    .populate("eventId", "title venue eventDate priceCents availableSeats")
    .sort({ createdAt: -1, _id: -1 })
    .lean();

  return res.status(200).json({ bookings });
}

export async function getBookingById(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, "Invalid booking ID", "INVALID_ID");
  }

  const booking = await Booking.findById(id)
    .populate("eventId", "title venue eventDate priceCents availableSeats")
    .lean();
  if (!booking) {
    throw new AppError(404, "Booking not found", "BOOKING_NOT_FOUND");
  }

  if (String(booking.userId) !== String(req.user.id) && req.user.role !== "ADMIN") {
    throw new AppError(403, "Forbidden: cannot access another user's booking", "FORBIDDEN");
  }

  return res.status(200).json({ booking });
}

export async function cancelBookingHandler(req, res) {
  const now = req.body?.nowOverride ? new Date(req.body.nowOverride) : new Date();
  const result = await cancelBooking({
    userId: req.user.id,
    bookingId: req.params.id,
    now,
  });
  return res.status(200).json(result);
}
