import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../backend/app.js";
import { Booking } from "../backend/models/Booking.js";
import { Event } from "../backend/models/Event.js";
import {
  clearTestDb,
  createSampleEvent,
  registerUser,
  startTestDb,
  stopTestDb,
} from "./helpers/dbHelper.js";

const app = createApp();

describe("Atomic Seat Reservations & Concurrency", () => {
  beforeAll(async () => {
    await startTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await stopTestDb();
  });

  it("Rejects booking when requested seats exceed available inventory", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({
      seatLabels: ["A1", "A2"],
      totalSeats: 2,
      availableSeats: 1,
      takenSeats: ["A1"],
    });

    const res = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({
        eventId: event._id,
        seats: ["A1", "A2"],
        idempotencyKey: "exceed-1",
      });

    expect(res.status).toBe(409);
    const unchanged = await Event.findById(event._id).lean();
    expect(unchanged.availableSeats).toBe(1);
    expect(await Booking.countDocuments({})).toBe(0);
  });

  it("Prevents double booking of the same seat under concurrent Promise.all requests", async () => {
    const users = await Promise.all(
      Array.from({ length: 6 }, () => registerUser(app))
    );
    const event = await createSampleEvent({ seatLabels: ["VIP1", "VIP2"] });

    const results = await Promise.all(
      users.map((u, idx) =>
        request(app)
          .post("/api/bookings")
          .set("Authorization", `Bearer ${u.token}`)
          .send({
            eventId: event._id,
            seats: ["VIP1"],
            idempotencyKey: `race-seat-${idx}`,
          })
      )
    );

    const created = results.filter((r) => r.status === 201);
    const conflicts = results.filter((r) => r.status === 409);

    expect(created).toHaveLength(1);
    expect(conflicts).toHaveLength(5);

    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(1);
    expect(dbEvent.takenSeats.filter((s) => s === "VIP1")).toHaveLength(1);
    expect(await Booking.countDocuments({ eventId: event._id })).toBe(1);
  });

  it("Prevents negative inventory when concurrent users compete for last seats", async () => {
    const users = await Promise.all(
      Array.from({ length: 5 }, () => registerUser(app))
    );
    const event = await createSampleEvent({
      seatLabels: ["S1", "S2"],
      totalSeats: 2,
      availableSeats: 2,
    });

    const responses = await Promise.all(
      users.map((u, idx) =>
        request(app)
          .post("/api/bookings")
          .set("Authorization", `Bearer ${u.token}`)
          .send({
            eventId: event._id,
            seats: [idx % 2 === 0 ? "S1" : "S2"],
            idempotencyKey: `cap-race-${idx}`,
          })
      )
    );

    const successes = responses.filter((r) => r.status === 201);
    expect(successes).toHaveLength(2);

    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(0);
    expect(dbEvent.availableSeats).toBeGreaterThanOrEqual(0);
    expect(dbEvent.takenSeats.sort()).toEqual(["S1", "S2"]);
  });

  it("Deduplicates concurrent duplicate booking submissions using idempotencyKey", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["A1", "A2", "A3"] });

    const responses = await Promise.all(
      Array.from({ length: 4 }, () =>
        request(app)
          .post("/api/bookings")
          .set("Authorization", `Bearer ${alice.token}`)
          .send({
            eventId: event._id,
            seats: ["A1", "A2"],
            idempotencyKey: "client-retry-key-42",
          })
      )
    );

    for (const r of responses) {
      expect([200, 201]).toContain(r.status);
    }

    const bookingIds = new Set(responses.map((r) => String(r.body.booking?._id)));
    expect(bookingIds.size).toBe(1);
    expect(await Booking.countDocuments({ userId: alice.user.id })).toBe(1);

    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(1);
  });

  it("Rejects booking containing duplicate or malformed seat labels with 400", async () => {
    const alice = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["A1", "A2"] });

    const dupRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({
        eventId: event._id,
        seats: ["A1", "A1"],
        idempotencyKey: "dup-label",
      });
    expect(dupRes.status).toBe(400);

    const invalidLabelRes = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({
        eventId: event._id,
        seats: ["Z99"],
        idempotencyKey: "bad-label",
      });
    expect(invalidLabelRes.status).toBe(400);

    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(2);
  });

  it("Allows booking non-overlapping seats concurrently across different users", async () => {
    const u1 = await registerUser(app);
    const u2 = await registerUser(app);
    const u3 = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["B1", "B2", "B3", "B4"] });

    const [r1, r2, r3] = await Promise.all([
      request(app)
        .post("/api/bookings")
        .set("Authorization", `Bearer ${u1.token}`)
        .send({ eventId: event._id, seats: ["B1"], idempotencyKey: "u1" }),
      request(app)
        .post("/api/bookings")
        .set("Authorization", `Bearer ${u2.token}`)
        .send({ eventId: event._id, seats: ["B2"], idempotencyKey: "u2" }),
      request(app)
        .post("/api/bookings")
        .set("Authorization", `Bearer ${u3.token}`)
        .send({ eventId: event._id, seats: ["B3", "B4"], idempotencyKey: "u3" }),
    ]);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r3.status).toBe(201);

    const dbEvent = await Event.findById(event._id).lean();
    expect(dbEvent.availableSeats).toBe(0);
    expect(dbEvent.takenSeats.sort()).toEqual(["B1", "B2", "B3", "B4"]);
  });

  it("Enforces strict booking ownership on detail and history endpoints", async () => {
    const alice = await registerUser(app);
    const bob = await registerUser(app);
    const event = await createSampleEvent({ seatLabels: ["A1", "A2"] });

    const b1 = await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ eventId: event._id, seats: ["A1"], idempotencyKey: "own-a" });
    await request(app)
      .post("/api/bookings")
      .set("Authorization", `Bearer ${bob.token}`)
      .send({ eventId: event._id, seats: ["A2"], idempotencyKey: "own-b" });

    const listAlice = await request(app)
      .get("/api/bookings")
      .set("Authorization", `Bearer ${alice.token}`);
    expect(listAlice.status).toBe(200);
    expect(listAlice.body.bookings).toHaveLength(1);

    const intruderDetail = await request(app)
      .get(`/api/bookings/${b1.body.booking._id}`)
      .set("Authorization", `Bearer ${bob.token}`);
    expect(intruderDetail.status).toBe(403);
  });
});
