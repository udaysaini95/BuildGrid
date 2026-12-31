export function errorHandler(err, _req, res, _next) {
  if (err && err.name === "ValidationError") {
    return res.status(400).json({ error: err.message });
  }
  if (err && err.name === "CastError") {
    return res.status(400).json({ error: "Invalid resource identifier" });
  }
  const status = err && Number.isInteger(err.statusCode) ? err.statusCode : 500;
  return res.status(status).json({
    error: status >= 500 ? "Internal server error" : err.message || "Request failed",
  });
}
