import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../backend/app.js";
import { Booking } from "../backend/models/Booking.js";
import { PaymentTransaction } from "../backend/models/PaymentTransaction.js";
import { mockPaymentGateway } from "../backend/utils/mockPaymentGateway.js";
import {
  clearTestDb,
  createSampleEvent,
  registerUser,
  startTestDb,
  stopTestDb,
} from "./helpers/dbHelper.js";

const app = createApp();

describe("Payment Initiation, Idempotency & Retries", () => {
  beforeAll(async () => {
    await startTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await stopTestDb();
  });

  it("Initiates and confirms payment, transitions booking to CONFIRMED", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["A1", "A2"], priceCents: 3500 });

    const bRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ eventId: event._id, seats: ["A1"], idempotencyKey: "pay-init-book" });
    const bookingId = bRes.body.booking._id;

    const initRes = await request(app)
      .post("/api/payments/initiate")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ bookingId, idempotencyKey: "tx-key-1" });
    expect(initRes.status).toBe(201);
    expect(initRes.body.transaction.status).toBe("PENDING");

    const confirmRes = await request(app)
      .post("/api/payments/confirm")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ bookingId, idempotencyKey: "tx-key-1", paymentToken: "tok_visa_ok" });

    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.transaction.status).toBe("SUCCEEDED");
    expect(confirmRes.body.booking.status).toBe("CONFIRMED");
    expect(confirmRes.body.booking.paymentStatus).toBe("SUCCEEDED");

    const dbBooking = await Booking.findById(bookingId).lean();
    expect(dbBooking.status).toBe("CONFIRMED");
  });

  it("Prevents duplicate payment transactions under duplicate idempotencyKey requests", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["A1", "A2"] });
    const bRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ eventId: event._id, seats: ["A1"], idempotencyKey: "pay-dup-b" });
    const bookingId = bRes.body.booking._id;

    const r1 = await request(app)
      .post("/api/payments/confirm")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ bookingId, idempotencyKey: "idem-pay-once", paymentToken: "tok_visa" });
    const r2 = await request(app)
      .post("/api/payments/confirm")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ bookingId, idempotencyKey: "idem-pay-once", paymentToken: "tok_visa" });

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(mockPaymentGateway.chargeCalls).toHaveLength(1);
    expect(await PaymentTransaction.countDocuments({ bookingId })).toBe(1);
    expect(r1.body.transaction.providerTxId).toBe(r2.body.transaction.providerTxId);
  });

  it("Prevents double-charging under concurrent Promise.all payment confirmations", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["B1", "B2"] });
    const bRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ eventId: event._id, seats: ["B1"], idempotencyKey: "pay-race-b" });
    const bookingId = bRes.body.booking._id;

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post("/api/payments/confirm")
          .set("Authorization", `Bearer ${alice.token}`)
          .send({ bookingId, idempotencyKey: "parallel-same-key", paymentToken: "tok_visa" })
      )
    );

    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.body.transaction.status).toBe("SUCCEEDED");
    }

    expect(mockPaymentGateway.chargeCalls).toHaveLength(1);
    expect(await PaymentTransaction.countDocuments({ bookingId })).toBe(1);
  });

  it("Retries transient mock payment gateway errors and settles cleanly", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["F1", "F2"] });
    const bRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ eventId: event._id, seats: ["F1"], idempotencyKey: "flaky-b" });
    const bookingId = bRes.body.booking._id;

    const res = await request(app)
      .post("/api/payments/confirm")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({
        bookingId,
        idempotencyKey: "flaky-key-2",
        paymentToken: "tok_flaky_2_recover",
        maxRetries: 2,
      });

    expect(res.status).toBe(200);
    expect(res.body.transaction.status).toBe("SUCCEEDED");
    expect(res.body.booking.status).toBe("CONFIRMED");
    expect(mockPaymentGateway.chargeCalls).toHaveLength(3);
  });

  it("Aborts without extra retries on deterministic card decline errors", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["C1"] });
    const bRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ eventId: event._id, seats: ["C1"], idempotencyKey: "decline-b" });
    const bookingId = bRes.body.booking._id;

    const res = await request(app)
      .post("/api/payments/confirm")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({
        bookingId,
        idempotencyKey: "decline-key-1",
        paymentToken: "tok_decline_card",
        maxRetries: 3,
      });

    expect(res.status).toBe(402);
    expect(mockPaymentGateway.chargeCalls).toHaveLength(1);
  });

  it("Rejects confirming payment for booking owned by another user with 403", async () => {
    const alice = await registerUser(app);
    const bob = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["O1"] });

    const bRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ eventId: event._id, seats: ["O1"], idempotencyKey: "owner-b" });

    const forbidden = await request(app)
      .post("/api/payments/confirm")
      .set("Authorization", `Bearer ${bob.token}`)
      .send({
        bookingId: bRes.body.booking._id,
        idempotencyKey: "bob-steal",
        paymentToken: "tok_visa",
      });

    expect(forbidden.status).toBe(403);
    expect(mockPaymentGateway.chargeCalls).toHaveLength(0);
  });

  it("Prevents re-paying an already CONFIRMED or CANCELLED booking", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["D1", "D2"] });
    const bRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ eventId: event._id, seats: ["D1"], idempotencyKey: "repay-b" });
    const bookingId = bRes.body.booking._id;

    await request(app)
      .post("/api/payments/confirm")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ bookingId, idempotencyKey: "first-pay", paymentToken: "tok_visa" });

    const repayNewKey = await request(app)
      .post("/api/payments/confirm")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ bookingId, idempotencyKey: "second-different-key", paymentToken: "tok_visa" });

    expect(repayNewKey.status).toBe(409);
    expect(mockPaymentGateway.chargeCalls).toHaveLength(1);
  });

  it("Persists failed PaymentTransaction status and keeps booking UNPAID on decline", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["E1"] });
    const bRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ eventId: event._id, seats: ["E1"], idempotencyKey: "fail-persist-b" });
    const bookingId = bRes.body.booking._id;

    const failRes = await request(app)
      .post("/api/payments/confirm")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({
        bookingId,
        idempotencyKey: "fail-key-1",
        paymentToken: "tok_decline_fraud",
      });

    expect(failRes.status).toBe(402);

    const [tx, dbBooking] = await Promise.all([
      PaymentTransaction.findOne({ bookingId, idempotencyKey: "fail-key-1" }).lean(),
      Booking.findById(bookingId).lean(),
    ]);

    expect(tx).not.toBeNull();
    expect(tx.status).toBe("FAILED");
    expect(dbBooking.status).toBe("PENDING");
    expect(dbBooking.paymentStatus).toBe("FAILED");
  });
});
