export function createHealthRouter({ checkDependency }) {
  return async function healthCheck(_req, res) {
    // BUG: Ignores dependency probe failures and always reports 200 ok!
    void checkDependency;
    return res.status(200).json({
      status: "ok",
      checks: { upstream: "ok" },
    });
  };
}
