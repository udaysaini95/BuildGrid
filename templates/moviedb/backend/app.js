import express from "express";
import { errorHandler } from "./middleware/errorHandler.js";
import { createMovieRateLimiter } from "./middleware/rateLimiter.js";
import { createMovieRouter } from "./routes/movieRoutes.js";

export function createApp(options = {}) {
  const app = express();
  app.use(express.json());

  const rateLimiter =
    options.rateLimiter ??
    createMovieRateLimiter({
      windowMs: options.rateLimitWindowMs ?? 60_000,
      maxRequests: options.rateLimitMax ?? 20,
      now: options.now,
    });

  app.locals.rateLimiter = rateLimiter;
  app.use("/api", createMovieRouter(rateLimiter));
  app.use(errorHandler);
  return app;
}
