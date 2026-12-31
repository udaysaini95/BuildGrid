import { MongoMemoryServer } from "mongodb-memory-server";

let mongod;

export async function setup() {
  mongod = await MongoMemoryServer.create({
    binary: process.env.MONGOMS_SYSTEM_BINARY
      ? { systemBinary: process.env.MONGOMS_SYSTEM_BINARY }
      : undefined,
  });
  process.env.TEST_MONGO_URI = mongod.getUri();
}

export async function teardown() {
  if (mongod) {
    await mongod.stop();
    mongod = null;
  }
}
