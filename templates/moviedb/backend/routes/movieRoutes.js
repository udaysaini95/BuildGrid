import { Router } from "express";
import {
  addMovieReview,
  createMovie,
  listMovies,
  searchMovies,
} from "../controllers/movieController.js";

export function createMovieRouter(rateLimiter) {
  const router = Router();
  const limitMiddleware = rateLimiter ?? ((_req, _res, next) => next());

  router.get("/movies", listMovies);
  router.get("/movies/search", limitMiddleware, searchMovies);
  router.post("/movies", limitMiddleware, createMovie);
  router.post("/movies/:id/reviews", limitMiddleware, addMovieReview);

  return router;
}
