import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../backend/app.js";
import { Booking } from "../backend/models/Booking.js";
import { Event } from "../backend/models/Event.js";
import { PaymentTransaction } from "../backend/models/PaymentTransaction.js";
import { cancelBooking, createBooking } from "../backend/services/bookingService.js";
import {
  clearTestDb,
  createSampleEvent,
  registerUser,
  startTestDb,
  stopTestDb,
} from "./helpers/dbHelper.js";

const app = createApp();

describe("MongoDB ACID Transactions & Rollback Integrity", () => {
  beforeAll(async () => {
    await startTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await stopTestDb();
    vi.restoreAllMocks();
  });

  it("Rolls back reserved seats when booking transaction fails mid-flight", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["A1", "A2", "A3"] });

    await expect(
      createBooking({
        userId: alice.user.id,
        eventId: event._id.toString(),
        seats: ["A1", "A2"],
        idempotencyKey: "midflight-fail-1",
        _testHooks: {
          beforeCommit: async () => {
            throw new Error("Simulated ledger crash after seat reservation");
          },
        },
      })
    ).rejects.toThrow("Simulated ledger crash");

    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(3);
    expect(dbEvent.takenSeats).toEqual([]);
    expect(await Booking.countDocuments({})).toBe(0);
  });

  it("Propagates MongoDB session across every operation inside booking transaction", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["S1", "S2"] });
    const capturedSessionIds = new Set();

    await expect(
      createBooking({
        userId: alice.user.id,
        eventId: event._id.toString(),
        seats: ["S1"],
        idempotencyKey: "session-prop-1",
        _testHooks: {
          beforeCommit: async (session) => {
            // Reads inside the transaction session MUST see uncommitted changes, while outside must not
            const inTxEvent = await Event.findById(event._id).session(session).lean();
            const inTxBooking = await Booking.findOne({ eventId: event._id }).session(session).lean();
            const outsideBooking = await Booking.findOne({ eventId: event._id }).lean();

            expect(inTxEvent.availableSeats).toBe(1);
            expect(inTxBooking).not.toBeNull();
            expect(outsideBooking).toBeNull();

            capturedSessionIds.add(session?.id ? JSON.stringify(session.id) : "none");
            throw new Error("Verify complete rollback of all session writes");
          },
        },
      })
    ).rejects.toThrow();

    expect(capturedSessionIds.size).toBe(1);
    expect(await Event.findById(event._id).lean()).toMatchObject({
      availableSeats: 2,
      takenSeats: [],
    });
    expect(await Booking.countDocuments({})).toBe(0);
  });

  it("Does not confirm booking or deduct seats when payment authorization fails", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["P1", "P2"] });

    const res = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({
        eventId: event._id,
        seats: ["P1"],
        idempotencyKey: "decline-on-create",
        confirmImmediately: true,
        paymentToken: "tok_decline_insufficient",
      });

    expect(res.status).toBe(402);

    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(2);
    expect(dbEvent.takenSeats).toEqual([]);
    expect(await Booking.countDocuments({ status: "CONFIRMED" })).toBe(0);
    expect(await PaymentTransaction.countDocuments({ status: "SUCCEEDED" })).toBe(0);
  });

  it("Rolls back inventory and booking status cleanly when database write errors occur", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["D1", "D2"] });

    const spy = vi.spyOn(Booking, "create").mockRejectedValueOnce(new Error("Simulated Mongo write outage"));

    await expect(
      createBooking({
        userId: alice.user.id,
        eventId: event._id.toString(),
        seats: ["D1"],
        idempotencyKey: "db-write-err",
      })
    ).rejects.toThrow();

    spy.mockRestore();

    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(2);
    expect(dbEvent.takenSeats).toEqual([]);
  });

  it("Re-throws transaction failure with non-2xx HTTP status instead of masking error", async () => {
    const alice = await registerUser(app);
    const fakeEventId = "507f1f77bcf86cd799439011";

    const res = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({
        eventId: fakeEventId,
        seats: ["A1"],
        idempotencyKey: "missing-event",
      });

    expect(res.status).toBe(404);
    expect(res.body.error).toBeTruthy();
  });

  it("Rolls back cancellation atomically if refund persistence fails mid-transaction", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["R1", "R2"] });

    const created = await createBooking({
      userId: alice.user.id,
      eventId: event._id.toString(),
      seats: ["R1"],
      idempotencyKey: "cancel-rollback-1",
      confirmImmediately: true,
      paymentToken: "tok_visa_ok",
    });

    await expect(
      cancelBooking({
        userId: alice.user.id,
        bookingId: created.booking._id.toString(),
        _testHooks: {
          beforeCommit: async () => {
            throw new Error("Refund DB persistence outage");
          },
        },
      })
    ).rejects.toThrow("Refund DB persistence outage");

    const dbBooking = await Booking.findById(created.booking._id).lean();
    const dbEvent = await Event.findById(event._id).lean();
    expect(dbBooking.status).toBe("CONFIRMED");
    expect(dbEvent.availableSeats).toBe(1);
    expect(dbEvent.takenSeats).toEqual(["R1"]);
  });
});
