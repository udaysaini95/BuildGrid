import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../backend/app.js";
import { Post } from "../backend/models/Post.js";
import { debounce } from "../backend/utils/debounce.js";
import { clearTestDb, registerUser, startTestDb, stopTestDb } from "./helpers/dbHelper.js";

const app = createApp();

describe("Multi-Keyword Search, Pagination & Debounce Utility", () => {
  beforeAll(async () => {
    await startTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await stopTestDb();
    vi.useRealTimers();
  });

  it("Searches users and posts with multi-keyword $and token matching", async () => {
    const alice = await registerUser(app, {
      username: "alice_systems",
      displayName: "Alice Distributed",
      bio: "Works on Redis and Kubernetes",
    });

    await Post.create([
      { authorId: alice.user.id, content: "Deep dive on indexing strategies for MongoDB scale" },
      { authorId: alice.user.id, content: "Deep dive on caching only" },
    ]);

    const res = await request(app)
      .get("/api/search?q=MongoDB+indexing")
      .timeout(600);

    expect(res.status).toBe(200);
    expect(res.body.posts).toHaveLength(1);
    expect(res.body.posts[0].content).toContain("MongoDB scale");

    const userRes = await request(app)
      .get("/api/search?q=distributed+redis")
      .timeout(600);
    expect(userRes.status).toBe(200);
    expect(userRes.body.users).toHaveLength(1);
    expect(userRes.body.users[0].username).toBe("alice_systems");
  });

  it("Escapes regex metacharacters cleanly in multi-keyword search", async () => {
    const alice = await registerUser(app, { username: "alice_regex" });
    await Post.create({
      authorId: alice.user.id,
      content: "Why does foo(bar)+baz* break naive search?",
    });

    const res = await request(app)
      .get("/api/search?q=" + encodeURIComponent("foo(bar)+baz*"))
      .timeout(600);

    expect(res.status).toBe(200);
    expect(res.body.posts).toHaveLength(1);
  });

  it("Excludes soft-deleted posts from search results", async () => {
    const alice = await registerUser(app, { username: "alice_sdel" });
    await Post.create([
      { authorId: alice.user.id, content: "Visible microservice guideline" },
      {
        authorId: alice.user.id,
        content: "Hidden deleted microservice guideline",
        isDeleted: true,
        deletedAt: new Date(),
      },
    ]);

    const res = await request(app)
      .get("/api/search?q=microservice")
      .timeout(600);

    expect(res.status).toBe(200);
    expect(res.body.posts).toHaveLength(1);
    expect(res.body.posts[0].content).toBe("Visible microservice guideline");
    expect(res.body.totalPosts).toBe(1);
  });

  it("Paginates search results with deterministic sort tie-breakers", async () => {
    const alice = await registerUser(app, { username: "alice_spage" });
    const sameDate = new Date("2026-02-01T00:00:00.000Z");

    await Post.insertMany([
      { authorId: alice.user.id, content: "Scale 1", createdAt: sameDate, updatedAt: sameDate },
      { authorId: alice.user.id, content: "Scale 2", createdAt: sameDate, updatedAt: sameDate },
      { authorId: alice.user.id, content: "Scale 3", createdAt: sameDate, updatedAt: sameDate },
      { authorId: alice.user.id, content: "Scale 4", createdAt: sameDate, updatedAt: sameDate },
    ]);

    const p1 = await request(app).get("/api/search?q=Scale&page=1&limit=2").timeout(600);
    const p2 = await request(app).get("/api/search?q=Scale&page=2&limit=2").timeout(600);

    const ids = [...p1.body.posts, ...p2.body.posts].map((doc) => String(doc._id));
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
  });

  it("Utility debounce delays execution and forwards latest arguments and this context", () => {
    vi.useFakeTimers();

    const received = [];
    const host = {
      tag: "search-host",
      run: debounce(function record(query, rank) {
        received.push({ tag: this?.tag, query, rank });
      }, 200),
    };

    host.run("re", 1);
    vi.advanceTimersByTime(100);
    host.run("red", 2);
    vi.advanceTimersByTime(100);
    host.run("redis", 3);

    expect(received).toHaveLength(0);
    vi.advanceTimersByTime(200);

    expect(received).toEqual([{ tag: "search-host", query: "redis", rank: 3 }]);
  });

  it("Utility debounce cancel aborts pending timer cleanly", () => {
    vi.useFakeTimers();
    const spy = vi.fn();
    const d = debounce(spy, 150);

    d("pending-call");
    vi.advanceTimersByTime(80);
    d.cancel();
    vi.advanceTimersByTime(200);

    expect(spy).not.toHaveBeenCalled();
  });
});
