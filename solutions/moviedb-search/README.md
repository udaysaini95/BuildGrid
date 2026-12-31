# Reference Solution: MovieDB (`moviedb-search`)

## Tasks Covered
1. **Default Sorting & Totals:** `Movie.find({}).sort({ rating: -1, releaseYear: -1, title: 1 })` returns deterministic order + `total`.
2. **Regex-Safe Case-Insensitive Search & Cast Matching:** Uses `escapeRegex(q.trim())` so special regex characters (`(2025)`, `.*`) never cause ReDoS/SyntaxError, and queries `$or: [{ title: regex }, { cast: regex }]`.
3. **Genre & Validated Year Filters:** Parses integer `minYear`/`maxYear`, validates `minYear <= maxYear` (`400`), and applies `$gte`/`$lte`.
4. **Creation & Review Deduplication:** Validates `isValidObjectId`, bounds-checks `releaseYear` (`1888..2100`) and `rating`, trims `reviewerName`, checks case-insensitive uniqueness (`409`), and recalculates `movie.rating`.
5. **Fixed-Window Per-IP Rate Limiter (`backend/middleware/rateLimiter.js`):**
   - **Root Causes in Baseline:** Shared `"global"` key instead of per-IP bucket; off-by-one `>=` blocked on request #5; new `bucket` wasn't saved into `Map`; missing `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `Retry-After` headers; returned `503` instead of `429`.
   - **Complexity:** O(1) time per request, O(active IPs) space.
