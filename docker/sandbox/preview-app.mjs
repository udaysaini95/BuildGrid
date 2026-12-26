import { createRequire } from "node:module";
import path from "node:path";

const WORK_DIR = "/work/repo";
const port = Number(process.env.PREVIEW_PORT || 3500);
const mongoUri = process.env.MONGOMS_URI;
const require = createRequire("/template/moviedb/package.json");
const express = require("express");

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

async function boot() {
  const { Movie } = await import(path.join(WORK_DIR, "backend/models/Movie.js"));
  // Connect the exact Mongoose singleton instance loaded by candidate ESM models
  await Movie.base.connect(mongoUri);

  if (process.env.SEED_ON_BOOT === "1") {
    const existingCount = await Movie.countDocuments();
    if (existingCount === 0) {
      await Movie.insertMany(SEED_MOVIES);
    }
  }

  const hostApp = express();
  hostApp.get("/__health", (_req, res) => {
    res.status(200).json({ ok: true });
  });

  hostApp.post("/__reset-db", async (_req, res) => {
    try {
      await Movie.deleteMany({});
      await Movie.insertMany(SEED_MOVIES);
      res.status(200).json({ ok: true, count: SEED_MOVIES.length });
    } catch (err) {
      res.status(500).json({ ok: false, error: err?.message || "Failed to reset DB" });
    }
  });

  hostApp.use(express.static(path.join(WORK_DIR, "frontend")));

  let candidateLoadError = null;
  try {
    const { createApp } = await import(`${path.join(WORK_DIR, "backend/app.js")}?v=${Date.now()}`);
    hostApp.use(createApp());
  } catch (err) {
    candidateLoadError = err instanceof Error ? err.message : String(err);
  }

  if (candidateLoadError) {
    hostApp.use("/api", (_req, res) => {
      res.status(500).json({
        error: `Backend failed to load after latest edit: ${candidateLoadError}`,
      });
    });
  }

  hostApp.listen(port, "127.0.0.1", () => {
    console.log(`[preview-app] listening on 127.0.0.1:${port}`);
  });
}

boot().catch((err) => {
  console.error("[preview-app] fatal boot error:", err);
  process.exit(1);
});
