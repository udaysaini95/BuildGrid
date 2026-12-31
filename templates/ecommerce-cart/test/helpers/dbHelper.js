import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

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
