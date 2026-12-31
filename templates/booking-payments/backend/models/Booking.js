import mongoose from "mongoose";

const bookingSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: "Event", required: true, index: true },
    seats: [{ type: String, required: true }],
    quantity: { type: Number, required: true, min: 1 },
    totalCents: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: ["PENDING", "CONFIRMED", "CANCELLED", "FAILED"],
      default: "PENDING",
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: ["UNPAID", "SUCCEEDED", "FAILED", "REFUNDED"],
      default: "UNPAID",
    },
    idempotencyKey: { type: String, default: null },
  },
  { timestamps: true }
);

bookingSchema.index(
  { userId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  }
);

export const Booking = mongoose.model("Booking", bookingSchema);
