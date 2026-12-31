import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const TEMPLATE_DIR = process.env.BUILDGRID_TEMPLATE_DIR || "/template/moviedb";
const WORK_DIR = "/work/repo";
const port = Number(process.env.PREVIEW_PORT || 3500);
const mongoUri = process.env.MONGOMS_URI;
const require = createRequire(path.join(TEMPLATE_DIR, "package.json"));
const express = require("express");

const LEGACY_SEED_MOVIES = [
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

async function bundleReactFrontendIfPresent() {
  const entry = path.join(WORK_DIR, "frontend", "src", "main.jsx");
  if (!fs.existsSync(entry)) return null;

  const outFile = "/tmp/preview-bundle.js";
  try {
    const esbuild = require("esbuild");
    await esbuild.build({
      entryPoints: [entry],
      bundle: true,
      format: "esm",
      jsx: "automatic",
      outfile: outFile,
      nodePaths: [path.join(TEMPLATE_DIR, "node_modules")],
      logLevel: "silent",
    });
    return { ok: true, outFile, error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, outFile: null, error: msg };
  }
}

async function boot() {
  const seedModPath = path.join(WORK_DIR, "backend", "previewSeed.js");
  let seedApi = null;

  if (fs.existsSync(seedModPath)) {
    const mod = await import(`${seedModPath}?v=${Date.now()}`);
    if (mongoUri && typeof mod.connectPreviewDatabase === "function") {
      await mod.connectPreviewDatabase(mongoUri);
    }
    seedApi = {
      seedOnBoot: async () => {
        if (typeof mod.seedPreviewDatabase === "function") {
          await mod.seedPreviewDatabase({ reset: false });
        }
      },
      resetDb: async () => {
        if (typeof mod.seedPreviewDatabase === "function") {
          return mod.seedPreviewDatabase({ reset: true });
        }
        return { ok: true };
      },
    };
  } else if (mongoUri) {
    const { Movie } = await import(path.join(WORK_DIR, "backend/models/Movie.js"));
    await Movie.base.connect(mongoUri);
    seedApi = {
      seedOnBoot: async () => {
        const existingCount = await Movie.countDocuments();
        if (existingCount === 0) {
          await Movie.insertMany(LEGACY_SEED_MOVIES);
        }
      },
      resetDb: async () => {
        await Movie.deleteMany({});
        await Movie.insertMany(LEGACY_SEED_MOVIES);
        return { ok: true, count: LEGACY_SEED_MOVIES.length };
      },
    };
  }

  if (process.env.SEED_ON_BOOT === "1" && seedApi) {
    await seedApi.seedOnBoot();
  }

  const hostApp = express();
  hostApp.get("/__health", (_req, res) => {
    res.status(200).json({ ok: true });
  });

  hostApp.post("/__reset-db", async (_req, res) => {
    try {
      const body = seedApi ? await seedApi.resetDb() : { ok: true };
      res.status(200).json({ ok: true, ...(typeof body === "object" && body ? body : {}) });
    } catch (err) {
      res.status(500).json({ ok: false, error: err?.message || "Failed to reset DB" });
    }
  });

  const bundleResult = await bundleReactFrontendIfPresent();
  if (bundleResult) {
    hostApp.get("/preview-bundle.js", (_req, res) => {
      res.type("application/javascript; charset=utf-8");
      if (bundleResult.ok && bundleResult.outFile) {
        return res.send(fs.readFileSync(bundleResult.outFile, "utf8"));
      }
      const escaped = JSON.stringify(
        `Frontend build error after latest edit:\n${bundleResult.error || "Unknown error"}`
      );
      return res.send(
        `const root = document.getElementById("root") || document.body; root.innerHTML = '<pre style="margin:24px;padding:16px;border-radius:10px;background:#1f1116;border:1px solid #881337;color:#fda4af;font-family:monospace;white-space:pre-wrap;">' + ${escaped} + '</pre>';`
      );
    });
  }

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
