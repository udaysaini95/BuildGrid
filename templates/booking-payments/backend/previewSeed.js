import bcrypt from "bcryptjs";
import { Booking } from "./models/Booking.js";
import { Event } from "./models/Event.js";
import { PaymentTransaction } from "./models/PaymentTransaction.js";
import { User } from "./models/User.js";

export async function connectPreviewDatabase(mongoUri) {
  await User.base.connect(mongoUri);
  await Promise.all([
    User.createCollection(),
    Event.createCollection(),
    Booking.createCollection(),
    PaymentTransaction.createCollection(),
  ]);
}

export async function seedPreviewDatabase({ reset = false } = {}) {
  if (reset) {
    await Promise.all([
      User.deleteMany({}),
      Event.deleteMany({}),
      Booking.deleteMany({}),
      PaymentTransaction.deleteMany({}),
    ]);
  }

  if ((await User.countDocuments()) === 0) {
    const demoPasswordHash = await bcrypt.hash("DemoPass123!", 10);
    const demoUser = await User.create({
      name: "Demo Guest",
      email: "demo@seatvault.local",
      passwordHash: demoPasswordHash,
      role: "USER",
    });

    const futureLong = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const futureMid = new Date(Date.now() + 36 * 60 * 60 * 1000);

    const [concert] = await Event.create([
      {
        title: "Distributed Systems Live Summit",
        venue: "Hall A · Seattle",
        eventDate: futureLong,
        seatLabels: ["A1", "A2", "A3", "B1", "B2", "B3"],
        takenSeats: ["A1"],
        totalSeats: 6,
        availableSeats: 5,
        priceCents: 4900,
        currency: "USD",
      },
      {
        title: "Concurrency Workshop: Deep Dive",
        venue: "Studio 4 · Bengaluru",
        eventDate: futureMid,
        seatLabels: ["S1", "S2", "S3", "S4"],
        takenSeats: [],
        totalSeats: 4,
        availableSeats: 4,
        priceCents: 2900,
        currency: "USD",
      },
    ]);

    await Booking.create({
      userId: demoUser._id,
      eventId: concert._id,
      seats: ["A1"],
      quantity: 1,
      totalCents: 4900,
      status: "CONFIRMED",
      paymentStatus: "SUCCEEDED",
      idempotencyKey: "seed-demo-booking-1",
    });
  }

  return { ok: true };
}
