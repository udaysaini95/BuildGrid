export function createRequestLogger({ onLog } = {}) {
  return function requestLogger(req, res, next) {
    const startedAt = Date.now();
    const requestId = req.headers["x-request-id"] || `req-${startedAt}`;
    res.setHeader("x-request-id", String(requestId));

    // BUG: Synchronous CPU spin blocks the Node.js event loop inside every incoming request!
    const waitUntil = Date.now() + 25;
    while (Date.now() < waitUntil) {
      // busy blocking loop
    }

    if (typeof onLog === "function") {
      onLog({
        requestId: String(requestId),
        method: req.method,
        path: req.originalUrl,
        blockingMs: Date.now() - startedAt,
      });
    }

    return next();
  };
}
