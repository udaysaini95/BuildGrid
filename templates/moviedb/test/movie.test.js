import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../backend/app.js";
import { Movie } from "../backend/models/Movie.js";

let mongod;
let clockMs = 1_700_000_000_000;
const app = createApp({
  rateLimitMax: 10,
  rateLimitWindowMs: 10_000,
  now: () => clockMs,
});

const SEED_MOVIES = [
  {
    title: "The Copper Lantern",
    cast: ["Maya Lin", "Devon Brooks"],
    genres: ["Mystery", "Drama"],
    releaseYear: 2021,
    rating: 8.6,
  },
  {
    title: "Asteroid Station",
    cast: ["Elena Vance", "Liam Kross"],
    genres: ["Sci-Fi", "Thriller"],
    releaseYear: 2023,
    rating: 8.9,
  },
  {
    title: "Glass Orchard",
    cast: ["Maya Lin", "Arthur Pendelton"],
    genres: ["Drama", "Sci-Fi"],
    releaseYear: 2012,
    rating: 7.4,
  },
];

beforeAll(async () => {
  mongod = await MongoMemoryServer.create({
    binary: process.env.MONGOMS_SYSTEM_BINARY
      ? { systemBinary: process.env.MONGOMS_SYSTEM_BINARY }
      : undefined,
  });
  await mongoose.connect(mongod.getUri());
}, 25000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
}, 15000);

beforeEach(async () => {
  clockMs = 1_700_000_000_000;
  app.locals.rateLimiter?.reset?.();
  await Movie.deleteMany({});
  await Movie.insertMany(SEED_MOVIES);
});

describe("MovieDB API Assessment", () => {
  it("Search by title (case-insensitive & regex-safe)", async () => {
    const partial = await request(app).get("/api/movies/search?q=lantern");
    expect(partial.status).toBe(200);
    expect(partial.body.movies.map((m) => m.title)).toEqual(["The Copper Lantern"]);

    // Special regex metacharacters like '(' or '.*' must be escaped safely instead of throwing 500
    await Movie.create({
      title: "Orbit (2025)",
      cast: ["Kai Ren"],
      genres: ["Sci-Fi"],
      releaseYear: 2025,
      rating: 8.1,
    });
    const metachar = await request(app).get("/api/movies/search?q=(2025)");
    expect(metachar.status).toBe(200);
    expect(metachar.body.movies.map((m) => m.title)).toEqual(["Orbit (2025)"]);
  });

  it("Search by celebrity in cast array", async () => {
    const res = await request(app).get("/api/movies/search?q=%20maya%20");
    expect(res.status).toBe(200);
    expect(res.body.movies.map((m) => m.title)).toEqual([
      "The Copper Lantern",
      "Glass Orchard",
    ]);
  });

  it("Filter by genre and releaseYear range", async () => {
    const res = await request(app).get(
      "/api/movies/search?genre=Sci-Fi&minYear=2015&maxYear=2024"
    );
    expect(res.status).toBe(200);
    expect(res.body.movies.map((m) => m.title)).toEqual(["Asteroid Station"]);

    const badRange = await request(app).get(
      "/api/movies/search?minYear=2025&maxYear=2010"
    );
    expect(badRange.status).toBe(400);

    const nonNumericYear = await request(app).get("/api/movies/search?minYear=abc");
    expect(nonNumericYear.status).toBe(400);
  });

  it("Create movie and prevent duplicate review", async () => {
    const badRes = await request(app).post("/api/movies").send({ rating: 9 });
    expect(badRes.status).toBe(400);

    const badYear = await request(app)
      .post("/api/movies")
      .send({ title: "Too Old", releaseYear: 1700, rating: 7 });
    expect(badYear.status).toBe(400);

    const createRes = await request(app).post("/api/movies").send({
      title: "  Solaris Echo  ",
      cast: ["Nora Cho"],
      genres: ["Sci-Fi"],
      releaseYear: 2024,
      rating: 8.2,
    });
    expect(createRes.status).toBe(201);
    expect(createRes.body.movie.title).toBe("Solaris Echo");
    const movieId = createRes.body.movie._id;

    const badIdReview = await request(app)
      .post("/api/movies/not-an-object-id/reviews")
      .send({ reviewerName: "Alex", rating: 8 });
    expect(badIdReview.status).toBe(400);

    const badScore = await request(app)
      .post(`/api/movies/${movieId}/reviews`)
      .send({ reviewerName: "Alex", rating: 15 });
    expect(badScore.status).toBe(400);

    const r1 = await request(app)
      .post(`/api/movies/${movieId}/reviews`)
      .send({ reviewerName: "Alex", rating: 9, comment: "Great pacing" });
    expect(r1.status).toBe(201);
    expect(r1.body.movie.rating).toBe(9);

    const rDup = await request(app)
      .post(`/api/movies/${movieId}/reviews`)
      .send({ reviewerName: " alex ", rating: 7, comment: "Duplicate" });
    expect(rDup.status).toBe(409);

    const r2 = await request(app)
      .post(`/api/movies/${movieId}/reviews`)
      .send({ reviewerName: "Sam", rating: 7, comment: "Solid" });
    expect(r2.status).toBe(201);
    expect(r2.body.movie.rating).toBe(8);
  });

  it("Rate limit search and write endpoints with Retry-After headers", async () => {
    for (let i = 1; i <= 10; i++) {
      const ok = await request(app)
        .get("/api/movies/search?q=Lantern")
        .set("x-forwarded-for", "203.0.113.42");
      expect(ok.status).toBe(200);
      expect(ok.headers["x-ratelimit-limit"]).toBe("10");
      expect(ok.headers["x-ratelimit-remaining"]).toBe(String(10 - i));
    }

    const blocked = await request(app)
      .get("/api/movies/search?q=Lantern")
      .set("x-forwarded-for", "203.0.113.42");
    expect(blocked.status).toBe(429);
    expect(blocked.headers["x-ratelimit-limit"]).toBe("10");
    expect(blocked.headers["x-ratelimit-remaining"]).toBe("0");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThanOrEqual(1);

    // Distinct client IP must remain unaffected
    const otherIp = await request(app)
      .get("/api/movies/search?q=Lantern")
      .set("x-forwarded-for", "203.0.113.99");
    expect(otherIp.status).toBe(200);
    expect(otherIp.headers["x-ratelimit-remaining"]).toBe("9");

    // Advance deterministic clock past 10s window: limit resets cleanly
    clockMs += 10_001;
    const afterReset = await request(app)
      .get("/api/movies/search?q=Lantern")
      .set("x-forwarded-for", "203.0.113.42");
    expect(afterReset.status).toBe(200);
    expect(afterReset.headers["x-ratelimit-remaining"]).toBe("9");
  });
});
