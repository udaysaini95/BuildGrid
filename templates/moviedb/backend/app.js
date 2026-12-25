import express from "express";
import movieRoutes from "./routes/movieRoutes.js";

export function createApp() {
  const app = express();
  app.use(express.json());
  app.use("/api", movieRoutes);
  return app;
}
