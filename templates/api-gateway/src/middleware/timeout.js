export function createTimeoutMiddleware(timeoutMs = 150) {
  return function timeoutMiddleware(req, res, next) {
    const controller = new AbortController();
    req.abortController = controller;
    req.signal = controller.signal;

    // BUG 1: Sends 504 response WITHOUT calling controller.abort() to cancel downstream work!
    // BUG 2: Does not check res.headersSent or track `finished`, allowing late downstream handler to crash with ERR_HTTP_HEADERS_SENT!
    const timer = setTimeout(() => {
      res.status(504).json({ error: "Gateway timeout", code: "GATEWAY_TIMEOUT" });
    }, timeoutMs);

    res.on("finish", () => {
      clearTimeout(timer);
    });

    return next();
  };
}
