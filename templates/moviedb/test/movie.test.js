import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../backend/app.js";
import { Movie } from "../backend/models/Movie.js";

let mongod;
const app = createApp();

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
  await Movie.deleteMany({});
  await Movie.insertMany(SEED_MOVIES);
});

describe("MovieDB API Assessment", () => {
  it("List all movies with default sorting", async () => {
    const res = await request(app).get("/api/movies");
    expect(res.status).toBe(200);
    expect(res.body.movies).toHaveLength(3);
    expect(res.body.movies[0].title).toBe("Asteroid Station");
  });

  it("Search by title (case-insensitive)", async () => {
    const res = await request(app).get("/api/movies/search?q=lantern");
    expect(res.status).toBe(200);
    expect(res.body.movies.map((m) => m.title)).toEqual(["The Copper Lantern"]);
  });

  it("Search by celebrity in cast array", async () => {
    const res = await request(app).get("/api/movies/search?q=maya");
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
  });

  it("Create movie and prevent duplicate review", async () => {
    const badRes = await request(app).post("/api/movies").send({ rating: 9 });
    expect(badRes.status).toBe(400);

    const createRes = await request(app).post("/api/movies").send({
      title: "Solaris Echo",
      cast: ["Nora Cho"],
      genres: ["Sci-Fi"],
      releaseYear: 2024,
      rating: 8.2,
    });
    expect(createRes.status).toBe(201);
    const movieId = createRes.body.movie._id;

    const r1 = await request(app)
      .post(`/api/movies/${movieId}/reviews`)
      .send({ reviewerName: "Alex", rating: 9, comment: "Great pacing" });
    expect(r1.status).toBe(201);

    const r2 = await request(app)
      .post(`/api/movies/${movieId}/reviews`)
      .send({ reviewerName: "alex", rating: 7, comment: "Duplicate" });
    expect(r2.status).toBe(409);
  });
});
