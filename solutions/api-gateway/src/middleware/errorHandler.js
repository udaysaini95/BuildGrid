import { AppError } from "../utils/appError.js";

export function errorHandler(err, _req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      ...(err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
    });
  }

  const isProd = process.env.NODE_ENV === "production";
  return res.status(500).json({
    error: isProd ? "Internal server error" : err?.message || "Internal server error",
    code: "INTERNAL_ERROR",
    ...(isProd ? {} : { stack: err?.stack }),
  });
}
