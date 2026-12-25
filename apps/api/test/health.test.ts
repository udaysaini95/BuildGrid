import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { redis } from "../src/lib/redis.js";

test("Fastify /health and /ready verify Postgres pgvector and Redis", async (t) => {
  const app = await buildApp();
  t.after(async () => {
    await app.close();
    await prisma.$disconnect();
    redis.disconnect();
  });

  const address = await app.listen({ port: 0, host: "127.0.0.1" });

  const healthRes = await fetch(`${address}/health`);
  assert.equal(healthRes.status, 200);
  const healthJson = (await healthRes.json()) as { status: string; service: string };
  assert.equal(healthJson.status, "ok");
  assert.equal(healthJson.service, "buildgrid-api");

  const readyRes = await fetch(`${address}/ready`);
  assert.equal(readyRes.status, 200);
  const readyJson = (await readyRes.json()) as {
    status: string;
    postgres: boolean;
    pgvector: boolean;
    redis: boolean;
  };
  assert.equal(readyJson.status, "ready");
  assert.equal(readyJson.postgres, true);
  assert.equal(readyJson.pgvector, true);
  assert.equal(readyJson.redis, true);
});
