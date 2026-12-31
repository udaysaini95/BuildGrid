export function createTimeoutMiddleware(timeoutMs = 150) {
  return function timeoutMiddleware(req, res, next) {
    const controller = new AbortController();
    req.abortController = controller;
    req.signal = controller.signal;
    req.timedOut = false;

    const timer = setTimeout(() => {
      req.timedOut = true;
      controller.abort();
      if (!res.headersSent) {
        res.status(504).json({ error: "Gateway timeout", code: "GATEWAY_TIMEOUT" });
      }
    }, timeoutMs);

    res.on("finish", () => {
      clearTimeout(timer);
    });
    res.on("close", () => {
      clearTimeout(timer);
    });

    return next();
  };
}
