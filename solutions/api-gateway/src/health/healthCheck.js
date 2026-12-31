function withTimeout(promise, ms = 250) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("Health probe timed out")), ms)
    ),
  ]);
}

export function createHealthRouter({ checkDependency }) {
  return async function healthCheck(_req, res) {
    const results = await Promise.allSettled([
      typeof checkDependency === "function"
        ? withTimeout(Promise.resolve().then(() => checkDependency()), 250)
        : Promise.resolve(true),
    ]);

    const upstreamOk = results[0].status === "fulfilled" && results[0].value !== false;
    return res.status(upstreamOk ? 200 : 503).json({
      status: upstreamOk ? "ok" : "degraded",
      checks: {
        upstream: upstreamOk ? "ok" : "down",
      },
    });
  };
}
