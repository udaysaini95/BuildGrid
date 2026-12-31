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
    const filter = {};

    if (typeof q === "string" && q.trim()) {
      const regex = new RegExp(escapeRegex(q.trim()), "i");
      filter.$or = [{ title: regex }, { cast: regex }];
    }

    if (typeof genre === "string" && genre.trim()) {
      filter.genres = genre.trim();
    }

    let parsedMin = null;
    let parsedMax = null;

    if (minYear !== undefined && String(minYear).trim() !== "") {
      parsedMin = Number(minYear);
      if (!Number.isInteger(parsedMin)) {
        return res.status(400).json({ error: "minYear must be an integer" });
      }
    }

    if (maxYear !== undefined && String(maxYear).trim() !== "") {
      parsedMax = Number(maxYear);
      if (!Number.isInteger(parsedMax)) {
        return res.status(400).json({ error: "maxYear must be an integer" });
      }
    }

    if (parsedMin !== null && parsedMax !== null && parsedMin > parsedMax) {
      return res.status(400).json({ error: "minYear cannot exceed maxYear" });
    }

    if (parsedMin !== null || parsedMax !== null) {
      filter.releaseYear = {};
      if (parsedMin !== null) filter.releaseYear.$gte = parsedMin;
      if (parsedMax !== null) filter.releaseYear.$lte = parsedMax;
    }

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
    const { title, cast, genres, releaseYear, rating } = req.body ?? {};
    const cleanTitle = typeof title === "string" ? title.trim() : "";
    if (!cleanTitle) {
      return res.status(400).json({ error: "title is required" });
    }

    if (!Number.isInteger(releaseYear) || releaseYear < 1888 || releaseYear > 2100) {
      return res.status(400).json({ error: "releaseYear must be an integer between 1888 and 2100" });
    }

    if (rating !== undefined && (typeof rating !== "number" || Number.isNaN(rating) || rating < 0 || rating > 10)) {
      return res.status(400).json({ error: "rating must be a number between 0 and 10" });
    }

    const movie = await Movie.create({
      title: cleanTitle,
      cast: Array.isArray(cast) ? cast : [],
      genres: Array.isArray(genres) ? genres : [],
      releaseYear,
      rating: rating ?? 0,
    });
    return res.status(201).json({ movie });
  } catch (err) {
    return next(err);
  }
}

export async function addMovieReview(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid movie ID" });
    }

    const { reviewerName, rating, comment } = req.body ?? {};
    const cleanReviewer = typeof reviewerName === "string" ? reviewerName.trim() : "";
    if (!cleanReviewer) {
      return res.status(400).json({ error: "reviewerName is required" });
    }

    if (typeof rating !== "number" || Number.isNaN(rating) || rating < 1 || rating > 10) {
      return res.status(400).json({ error: "Review rating must be between 1 and 10" });
    }

    const movie = await Movie.findById(id);
    if (!movie) {
      return res.status(404).json({ error: "Movie not found" });
    }

    const duplicate = movie.reviews.some(
      (r) => r.reviewerName.trim().toLowerCase() === cleanReviewer.toLowerCase()
    );
    if (duplicate) {
      return res.status(409).json({ error: "Reviewer has already reviewed this movie" });
    }

    movie.reviews.push({
      reviewerName: cleanReviewer,
      rating,
      comment: typeof comment === "string" ? comment.trim() : "",
    });
    const avg =
      movie.reviews.reduce((sum, r) => sum + r.rating, 0) / movie.reviews.length;
    movie.rating = Math.round(avg * 100) / 100;
    await movie.save();

    return res.status(201).json({ movie });
  } catch (err) {
    return next(err);
  }
}
