import { Movie } from "../models/Movie.js";

export async function listMovies(_req, res) {
  try {
    const movies = await Movie.find({}).sort({ rating: -1 }).lean();
    return res.status(200).json({ movies });
  } catch (err) {
    return res.status(500).json({ error: "Failed to list movies" });
  }
}

export async function searchMovies(req, res) {
  try {
    const { q, genre, minYear, maxYear } = req.query;
    // BUG: Currently ignores case-insensitive title, cast search, and genre/year bounds
    const filter = {};
    if (q) {
      filter.title = q;
    }

    const movies = await Movie.find(filter).sort({ rating: -1 }).lean();
    return res.status(200).json({ movies });
  } catch (err) {
    return res.status(500).json({ error: "Search failed" });
  }
}

export async function createMovie(req, res) {
  try {
    // BUG: Missing validation for required title & numeric releaseYear
    const movie = await Movie.create(req.body);
    return res.status(201).json({ movie });
  } catch (err) {
    return res.status(500).json({ error: "Failed to create movie" });
  }
}

export async function addMovieReview(req, res) {
  try {
    const { id } = req.params;
    const { reviewerName, rating, comment } = req.body;

    const movie = await Movie.findById(id);
    if (!movie) {
      return res.status(404).json({ error: "Movie not found" });
    }

    // BUG: Does not prevent duplicate reviews by the same reviewerName (case-insensitive)
    movie.reviews.push({ reviewerName, rating, comment });
    await movie.save();

    return res.status(201).json({ movie });
  } catch (err) {
    return res.status(500).json({ error: "Failed to add review" });
  }
}
