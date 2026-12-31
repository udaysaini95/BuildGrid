const IDEMPOTENT_METHODS = new Set(["GET", "HEAD", "OPTIONS", "PUT", "DELETE"]);

export async function executeWithRetry({
  method = "GET",
  headers = {},
  maxRetries = 2,
  backoffMs = 5,
  operation,
}) {
  // BUG: Retries ALL failed HTTP methods including un-idempotent POST without Idempotency-Key!
  void IDEMPOTENT_METHODS;
  void headers;

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries) {
        break;
      }
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }
  throw lastError;
}
