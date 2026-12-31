const IDEMPOTENT_METHODS = new Set(["GET", "HEAD", "OPTIONS", "PUT", "DELETE"]);

function isRetrySafe(method, headers = {}) {
  const upperMethod = String(method || "GET").toUpperCase();
  if (IDEMPOTENT_METHODS.has(upperMethod)) {
    return true;
  }
  const hasIdempotencyKey = Object.entries(headers || {}).some(
    ([k, v]) => k.toLowerCase() === "idempotency-key" && typeof v === "string" && v.trim().length > 0
  );
  return hasIdempotencyKey;
}

export async function executeWithRetry({
  method = "GET",
  headers = {},
  maxRetries = 2,
  backoffMs = 5,
  operation,
}) {
  const allowedRetries = isRetrySafe(method, headers) ? maxRetries : 0;

  let lastError;
  for (let attempt = 0; attempt <= allowedRetries; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (err) {
      lastError = err;
      if (attempt >= allowedRetries) {
        break;
      }
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }
  throw lastError;
}
