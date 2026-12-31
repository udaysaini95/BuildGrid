import { Movie } from "./models/Movie.js";

export const SEED_MOVIES = [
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

export async function connectPreviewDatabase(mongoUri) {
  await Movie.base.connect(mongoUri);
}

export async function seedPreviewDatabase({ reset = false } = {}) {
  if (reset) {
    await Movie.deleteMany({});
  }
  const count = await Movie.countDocuments();
  if (count === 0) {
    await Movie.insertMany(SEED_MOVIES);
  }
  return { count: await Movie.countDocuments() };
}
