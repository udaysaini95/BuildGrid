import mongoose from "mongoose";

const paymentTransactionSchema = new mongoose.Schema(
  {
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Booking",
      required: true,
      index: true,
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    amountCents: { type: Number, required: true, min: 0 },
    refundedCents: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: "USD" },
    paymentToken: { type: String, default: null },
    providerTxId: { type: String, default: null },
    providerRefundId: { type: String, default: null },
    idempotencyKey: { type: String, required: true },
    status: {
      type: String,
      enum: ["PENDING", "SUCCEEDED", "FAILED", "REFUNDED"],
      default: "PENDING",
    },
    failureReason: { type: String, default: null },
  },
  { timestamps: true }
);

paymentTransactionSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });

export const PaymentTransaction = mongoose.model(
  "PaymentTransaction",
  paymentTransactionSchema
);
