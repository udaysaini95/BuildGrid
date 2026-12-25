import { Router } from "express";
import {
  addMovieReview,
  createMovie,
  listMovies,
  searchMovies,
} from "../controllers/movieController.js";

const router = Router();

router.get("/movies", listMovies);
router.get("/movies/search", searchMovies);
router.post("/movies", createMovie);
router.post("/movies/:id/reviews", addMovieReview);

export default router;
