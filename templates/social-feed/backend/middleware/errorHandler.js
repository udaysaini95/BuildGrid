import { AppError } from "../utils/appError.js";

export function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code });
  }
  if (err && err.name === "ValidationError") {
    return res.status(400).json({ error: err.message, code: "VALIDATION_ERROR" });
  }
  if (err && err.name === "CastError") {
    return res.status(400).json({ error: "Invalid identifier format", code: "INVALID_ID" });
  }
  if (err && err.code === 11000) {
    return res.status(409).json({ error: "Duplicate relationship or entry", code: "CONFLICT" });
  }
  return res.status(500).json({ error: "Internal server error", code: "INTERNAL_ERROR" });
}
