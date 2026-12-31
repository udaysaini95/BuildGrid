import mongoose from "mongoose";

const eventSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    venue: { type: String, required: true, trim: true },
    eventDate: { type: Date, required: true },
    seatLabels: [{ type: String, trim: true }],
    takenSeats: [{ type: String, trim: true }],
    totalSeats: { type: Number, required: true, min: 0 },
    availableSeats: { type: Number, required: true, min: 0 },
    priceCents: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "USD" },
    status: { type: String, enum: ["ACTIVE", "CANCELLED"], default: "ACTIVE" },
  },
  { timestamps: true }
);

export const Event = mongoose.model("Event", eventSchema);
