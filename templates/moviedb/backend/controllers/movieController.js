import mongoose from "mongoose";
import { escapeRegex } from "../utils/escapeRegex.js";
import { Movie } from "../models/Movie.js";

export async function listMovies(_req, res, next) {
  try {
    const movies = await Movie.find({})
      .sort({ rating: -1, releaseYear: -1, title: 1 })
      .lean();
    return res.status(200).json({ movies, total: movies.length });
  } catch (err) {
    return next(err);
  }
}

export async function searchMovies(req, res, next) {
  try {
    const { q, genre, minYear, maxYear } = req.query;
    // BUG: Currently ignores regex escaping, case-insensitive title/cast matching,
    // genre filter, and numeric year bounds/validation
    void escapeRegex;
    const filter = {};
    if (q) {
      filter.title = q;
    }
    void genre;
    void minYear;
    void maxYear;

    const movies = await Movie.find(filter)
      .sort({ rating: -1, releaseYear: -1, title: 1 })
      .lean();
    return res.status(200).json({ movies, total: movies.length });
  } catch (err) {
    return next(err);
  }
}

export async function createMovie(req, res, next) {
  try {
    // BUG: Missing validation for non-empty title, releaseYear integer bounds (1888..2100),
    // and rating range (0..10)
    const movie = await Movie.create(req.body);
    return res.status(201).json({ movie });
  } catch (err) {
    return next(err);
  }
}

export async function addMovieReview(req, res, next) {
  try {
    const { id } = req.params;
    const { reviewerName, rating, comment } = req.body ?? {};

    // BUG 1: Does not validate mongoose.isValidObjectId(id) or rating/reviewerName inputs
    const movie = await Movie.findById(id);
    if (!movie) {
      return res.status(404).json({ error: "Movie not found" });
    }

    // BUG 2: Allows duplicate reviews by the same reviewerName (case-insensitive)
    // and does not recalculate movie.rating from its reviews
    movie.reviews.push({ reviewerName, rating, comment });
    await movie.save();

    return res.status(201).json({ movie });
  } catch (err) {
    return next(err);
  }
}

void mongoose;
