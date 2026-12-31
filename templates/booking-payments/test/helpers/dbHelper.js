import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import { Booking } from "../../backend/models/Booking.js";
import { Event } from "../../backend/models/Event.js";
import { PaymentTransaction } from "../../backend/models/PaymentTransaction.js";
import { User } from "../../backend/models/User.js";
import { mockPaymentGateway } from "../../backend/utils/mockPaymentGateway.js";

let localReplSet;

export async function startTestDb() {
  let uri = process.env.TEST_MONGO_URI;
  if (!uri) {
    localReplSet = await MongoMemoryReplSet.create({
      binary: process.env.MONGOMS_SYSTEM_BINARY
        ? { systemBinary: process.env.MONGOMS_SYSTEM_BINARY }
        : undefined,
      replSet: { count: 1, storageEngine: "wiredTiger" },
    });
    uri = localReplSet.getUri();
  }
  await mongoose.connect(uri);
  await Promise.all([
    User.createCollection(),
    Event.createCollection(),
    Booking.createCollection(),
    PaymentTransaction.createCollection(),
  ]);
  await Promise.all([
    User.syncIndexes(),
    Event.syncIndexes(),
    Booking.syncIndexes(),
    PaymentTransaction.syncIndexes(),
  ]);
}

export async function clearTestDb() {
  mockPaymentGateway.reset();
  const collections = mongoose.connection.collections;
  await Promise.all(
    Object.values(collections).map((collection) => collection.deleteMany({}))
  );
}

export async function stopTestDb() {
  await mongoose.disconnect();
  if (localReplSet) {
    await localReplSet.stop();
    localReplSet = null;
  }
}

export async function registerUser(app, overrides = {}) {
  const seed = Math.random().toString(36).slice(2, 8);
  const res = await request(app)
    .post("/api/auth/register")
    .send({
      name: overrides.name || `User ${seed}`,
      email: overrides.email || `user_${seed}@seatvault.local`,
      password: overrides.password || "StrongPass123!",
      role: overrides.role || "USER",
    });

  return { token: res.body.token, user: res.body.user };
}

export async function createSampleEvent(overrides = {}) {
  const labels = overrides.seatLabels ?? ["A1", "A2", "A3", "A4", "B1", "B2"];
  const totalSeats = overrides.totalSeats ?? (labels.length > 0 ? labels.length : 6);
  return Event.create({
    title: overrides.title || "Backend Architecture Conference",
    venue: overrides.venue || "Hall 1",
    eventDate: overrides.eventDate || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    seatLabels: labels,
    takenSeats: overrides.takenSeats || [],
    totalSeats,
    availableSeats: overrides.availableSeats ?? totalSeats,
    priceCents: overrides.priceCents ?? 5000,
    currency: overrides.currency || "USD",
    status: overrides.status || "ACTIVE",
  });
}
