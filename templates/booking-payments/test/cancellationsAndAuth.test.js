import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../backend/app.js";
import { JWT_SECRET } from "../backend/config/constants.js";
import { Booking } from "../backend/models/Booking.js";
import { Event } from "../backend/models/Event.js";
import { PaymentTransaction } from "../backend/models/PaymentTransaction.js";
import {
  clearTestDb,
  createSampleEvent,
  registerUser,
  startTestDb,
  stopTestDb,
} from "./helpers/dbHelper.js";

const app = createApp();

describe("Cancellations, Tiered Refunds, Auth & Admin Inventory", () => {
  beforeAll(async () => {
    await startTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await stopTestDb();
  });

  it("Cancels confirmed booking, restores seats atomically, and issues full refund (>48h)", async () => {
    const alice = await registerUser(app);
    const eventDate = new Date("2026-06-10T18:00:00.000Z");
    const now72hBefore = new Date("2026-06-07T18:00:00.000Z");
    const event = await createSampleEvent({
      seatLabels: ["A1", "A2", "A3"],
      priceCents: 4000,
      eventDate,
    });

    const bookRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({
        eventId: event._id,
        seats: ["A1", "A2"],
        idempotencyKey: "full-ref-b",
        confirmImmediately: true,
        paymentToken: "tok_visa",
      });

    const cancelRes = await request(app)
      .post(`/api/bookings/${bookRes.body.booking._id}/cancel`)
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ nowOverride: now72hBefore.toISOString() });

    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.booking.status).toBe("CANCELLED");
    expect(cancelRes.body.refundCents).toBe(8000);

    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(3);
    expect(dbEvent.takenSeats).toEqual([]);

    const tx = await PaymentTransaction.findOne({ bookingId: bookRes.body.booking._id }).lean();
    expect(tx.status).toBe("REFUNDED");
    expect(tx.refundedCents).toBe(8000);
  });

  it("Calculates 50% tiered refund cleanly for cancellations within 24h-48h window", async () => {
    const alice = await registerUser(app);
    const eventDate = new Date("2026-06-10T18:00:00.000Z");
    const now36hBefore = new Date("2026-06-09T06:00:00.000Z");
    const event = await createSampleEvent({
      seatLabels: ["M1"],
      priceCents: 1001, // Odd cent count verifies exact integer floor division
      eventDate,
    });

    const bookRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({
        eventId: event._id,
        seats: ["M1"],
        idempotencyKey: "half-ref-b",
        confirmImmediately: true,
        paymentToken: "tok_visa",
      });

    const cancelRes = await request(app)
      .post(`/api/bookings/${bookRes.body.booking._id}/cancel`)
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ nowOverride: now36hBefore.toISOString() });

    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.refundCents).toBe(500);

    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(1);
    expect(dbEvent.takenSeats).toEqual([]);
  });

  it("Issues 0% refund while still releasing seats for cancellations under 24h", async () => {
    const alice = await registerUser(app);
    const eventDate = new Date("2026-06-10T18:00:00.000Z");
    const now6hBefore = new Date("2026-06-10T12:00:00.000Z");
    const event = await createSampleEvent({
      seatLabels: ["L1", "L2"],
      priceCents: 5000,
      eventDate,
    });

    const bookRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({
        eventId: event._id,
        seats: ["L1"],
        idempotencyKey: "zero-ref-b",
        confirmImmediately: true,
        paymentToken: "tok_visa",
      });

    const cancelRes = await request(app)
      .post(`/api/bookings/${bookRes.body.booking._id}/cancel`)
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ nowOverride: now6hBefore.toISOString() });

    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.booking.status).toBe("CANCELLED");
    expect(cancelRes.body.refundCents).toBe(0);

    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(2);
    expect(dbEvent.takenSeats).toEqual([]);
  });

  it("Rejects double cancellation and refuses to inflate inventory twice", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["D1", "D2"] });

    const bookRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({
        eventId: event._id,
        seats: ["D1"],
        idempotencyKey: "dbl-cancel-b",
      });

    const first = await request(app)
      .post(`/api/bookings/${bookRes.body.booking._id}/cancel`)
      .set("Authorization", `Bearer ${alice.token}`);
    expect(first.status).toBe(200);

    const second = await request(app)
      .post(`/api/bookings/${bookRes.body.booking._id}/cancel`)
      .set("Authorization", `Bearer ${alice.token}`);
    expect(second.status).toBe(409);

    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(2);
    expect(await Booking.findById(bookRes.body.booking._id).lean()).toMatchObject({
      status: "CANCELLED",
    });
  });

  it("Rejects expired and malformed JWT tokens with 401", async () => {
    const alice = await registerUser(app);
    const expiredToken = jwt.sign(
      {
        id: alice.user.id,
        email: alice.user.email,
        role: "USER",
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      JWT_SECRET
    );

    const expiredRes = await request(app)
      .get("/api/bookings")
      .set("Authorization", `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);

    const badSigRes = await request(app)
      .get("/api/bookings")
      .set("Authorization", "Bearer invalid.jwt.token");
    expect(badSigRes.status).toBe(401);
  });

  it("Enforces ADMIN role and prevents concurrent inventory over-reduction", async () => {
    const regularUser = await registerUser(app, { role: "USER" });
    const adminUser = await registerUser(app, { role: "ADMIN" });
    const event = await createSampleEvent({
      seatLabels: [],
      totalSeats: 10,
      availableSeats: 10,
    });

    const forbidden = await request(app)
      .patch(`/api/events/${event._id}/inventory`)
      .set("Authorization", `Bearer ${regularUser.token}`)
      .send({ delta: -2 });
    expect(forbidden.status).toBe(403);

    // 4 parallel decrements of 3 from 10 available -> max 3 can succeed (9 subtracted), 4th MUST fail 409!
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        request(app)
          .patch(`/api/events/${event._id}/inventory`)
          .set("Authorization", `Bearer ${adminUser.token}`)
          .send({ delta: -3 })
      )
    );

    const okCount = results.filter((r) => r.status === 200).length;
    const conflictCount = results.filter((r) => r.status === 409).length;

    expect(okCount).toBe(3);
    expect(conflictCount).toBe(1);

    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(1);
    expect(dbEvent.totalSeats).toBe(1);
  });

  it("Rejects admin inventory reduction below already taken seats with 409", async () => {
    const adminUser = await registerUser(app, { role: "ADMIN" });
    const event = await createSampleEvent({
      seatLabels: ["A1", "A2", "A3", "A4"],
      takenSeats: ["A1", "A2", "A3"],
      totalSeats: 4,
      availableSeats: 1,
    });

    const res = await request(app)
      .patch(`/api/events/${event._id}/inventory`)
      .set("Authorization", `Bearer ${adminUser.token}`)
      .send({ delta: -2 });

    expect(res.status).toBe(409);
    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(1);
    expect(dbEvent.totalSeats).toBe(4);
  });
});
