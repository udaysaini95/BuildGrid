export function createRequestLogger({ onLog } = {}) {
  return function requestLogger(req, res, next) {
    const startedAt = Date.now();
    const requestId = req.headers["x-request-id"] || `req-${startedAt}`;
    res.setHeader("x-request-id", String(requestId));

    res.on("finish", () => {
      if (typeof onLog === "function") {
        setImmediate(() => {
          onLog({
            requestId: String(requestId),
            method: req.method,
            path: req.originalUrl,
            statusCode: res.statusCode,
            durationMs: Date.now() - startedAt,
          });
        });
      }
    });

    return next();
  };
}
