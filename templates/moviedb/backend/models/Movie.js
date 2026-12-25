import mongoose from "mongoose";

const reviewSchema = new mongoose.Schema(
  {
    reviewerName: { type: String, required: true, trim: true },
    rating: { type: Number, required: true, min: 1, max: 10 },
    comment: { type: String, default: "" },
  },
  { timestamps: true }
);

const movieSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, index: true },
    cast: [{ type: String, trim: true }],
    genres: [{ type: String, trim: true }],
    releaseYear: { type: Number, required: true },
    rating: { type: Number, default: 0, min: 0, max: 10 },
    reviews: [reviewSchema],
  },
  { timestamps: true }
);

export const Movie = mongoose.model("Movie", movieSchema);
