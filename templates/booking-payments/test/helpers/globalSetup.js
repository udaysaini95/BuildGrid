import { MongoMemoryReplSet } from "mongodb-memory-server";

let replSet;

export async function setup() {
  replSet = await MongoMemoryReplSet.create({
    binary: process.env.MONGOMS_SYSTEM_BINARY
      ? { systemBinary: process.env.MONGOMS_SYSTEM_BINARY }
      : undefined,
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  process.env.TEST_MONGO_URI = replSet.getUri();
}

export async function teardown() {
  if (replSet) {
    await replSet.stop();
    replSet = null;
  }
}
