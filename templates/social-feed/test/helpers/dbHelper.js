import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";

let localMongod;

export async function startTestDb() {
  let uri = process.env.TEST_MONGO_URI;
  if (!uri) {
    localMongod = await MongoMemoryServer.create({
      binary: process.env.MONGOMS_SYSTEM_BINARY
        ? { systemBinary: process.env.MONGOMS_SYSTEM_BINARY }
        : undefined,
    });
    uri = localMongod.getUri();
  }
  await mongoose.connect(uri);
}

export async function clearTestDb() {
  const collections = mongoose.connection.collections;
  await Promise.all(
    Object.values(collections).map((collection) => collection.deleteMany({}))
  );
}

export async function stopTestDb() {
  await mongoose.disconnect();
  if (localMongod) {
    await localMongod.stop();
    localMongod = null;
  }
}

export async function registerUser(app, overrides = {}) {
  const seed = Math.random().toString(36).slice(2, 8);
  const payload = {
    username: overrides.username || `user_${seed}`,
    displayName: overrides.displayName || `User ${seed}`,
    email: overrides.email || `user_${seed}@pulsefeed.local`,
    password: overrides.password || "StrongPass123!",
    bio: overrides.bio || "Building distributed backends",
    role: overrides.role || "USER",
  };

  const res = await request(app).post("/api/auth/register").send(payload);
  return {
    token: res.body.token,
    user: res.body.user,
    status: res.status,
  };
}
