import mongoose from "mongoose";
import { Event } from "../models/Event.js";
import { AppError } from "../utils/appError.js";

export async function listEvents(_req, res) {
  const events = await Event.find({ status: "ACTIVE" })
    .sort({ eventDate: 1, _id: 1 })
    .lean();
  return res.status(200).json({ events });
}

export async function getEventById(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, "Invalid event ID", "INVALID_ID");
  }

  const event = await Event.findById(id).lean();
  if (!event) {
    throw new AppError(404, "Event not found", "EVENT_NOT_FOUND");
  }

  return res.status(200).json({ event });
}

export async function createEvent(req, res) {
  const { title, venue, eventDate, seatLabels, totalSeats, priceCents, currency } = req.body ?? {};
  if (!title || !venue || !eventDate) {
    throw new AppError(400, "title, venue, and eventDate are required", "VALIDATION_ERROR");
  }

  const labels = Array.isArray(seatLabels)
    ? seatLabels.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const count = labels.length > 0 ? labels.length : Number(totalSeats || 0);
  if (!Number.isInteger(count) || count <= 0) {
    throw new AppError(400, "Positive seat count required", "VALIDATION_ERROR");
  }

  const price = Number(priceCents);
  if (!Number.isFinite(price) || price < 0) {
    throw new AppError(400, "Valid priceCents required", "VALIDATION_ERROR");
  }

  const event = await Event.create({
    title: String(title).trim(),
    venue: String(venue).trim(),
    eventDate: new Date(eventDate),
    seatLabels: labels,
    takenSeats: [],
    totalSeats: count,
    availableSeats: count,
    priceCents: Math.round(price),
    currency: currency || "USD",
  });

  return res.status(201).json({ event: event.toObject() });
}

export async function adjustInventory(req, res) {
  const { id } = req.params;
  const delta = Number(req.body?.delta);
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, "Invalid event ID", "INVALID_ID");
  }
  if (!Number.isInteger(delta) || delta === 0) {
    throw new AppError(400, "Integer non-zero delta required", "VALIDATION_ERROR");
  }

  // BUG: Non-atomic read-modify-save overwrites concurrent updates and allows negative seats!
  const event = await Event.findById(id);
  if (!event) {
    throw new AppError(404, "Event not found", "EVENT_NOT_FOUND");
  }

  event.totalSeats += delta;
  event.availableSeats += delta;
  await event.save();

  return res.status(200).json({ event: event.toObject() });
}
