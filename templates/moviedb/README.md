# MovieDB — Express & MongoDB Search API

**Difficulty:** `EASY` · **Time Limit:** `40 minutes` · **Verification Suite:** `5 automated tests`  
**Stack:** Node.js, Express, MongoDB, Mongoose, Vitest, Supertest

---

## Overview

MovieDB is a movie catalog and review REST API backed by MongoDB (via Mongoose) with an interactive preview storefront. You are inheriting an existing Express service whose search filtering, input validation, duplicate-review protection, and per-IP rate limiting do not yet satisfy production requirements.

Your task is to diagnose and fix the backend behavior across routes, controllers, middleware, and utilities so that all **5 verification tests** pass without breaking existing endpoints or frontend rendering.

---

## Repository Structure

```text
moviedb/
├── backend/
│   ├── app.js                     # createApp({ rateLimiter, rateLimitMax, rateLimitWindowMs, now })
│   ├── previewSeed.js             # Sample catalog seed for live preview
│   ├── controllers/
│   │   └── movieController.js     # Catalog list, search, movie create, review create
│   ├── middleware/
│   │   ├── errorHandler.js        # Central JSON error handler
│   │   └── rateLimiter.js         # Per-IP fixed-window rate limiter factory
│   ├── models/
│   │   └── Movie.js               # Movie & embedded Review Mongoose schema
│   ├── routes/
│   │   └── movieRoutes.js         # /api/movies routes
│   └── utils/
│       └── escapeRegex.js         # Regex escaping helper
├── frontend/                      # Read-only preview UI (locked)
│   ├── index.html
│   └── app.js
└── test/                          # Automated grading & verification suite (locked)
    └── movie.test.js
```

---

## Data Model (`Movie`)

| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `title` | `String` | Required, trimmed, indexed |
| `cast` | `String[]` | Trimmed actor names |
| `genres` | `String[]` | Trimmed genre labels |
| `releaseYear` | `Number` | Required (`1888`–`2100`) |
| `rating` | `Number` | Average score `0`–`10` (rounded to 1 decimal place on review updates) |
| `reviews` | `Review[]` | `{ reviewerName, rating (1–10), comment }` |

---

## API Specification & Requirements

### 1. Catalog Listing — `GET /api/movies`
- Returns `{ movies }` sorted in descending order by rating.

### 2. Search & Filtering — `GET /api/movies/search`
Query parameters: `q`, `genre`, `minYear`, `maxYear`
- **Text query (`q`):** Performs a case-insensitive partial match against both `title` and elements of `cast`. Leading/trailing whitespace must be trimmed and special regex metacharacters (e.g., `(`, `)`, `[`, `+`, `*`, `?`, `.`) must be safely escaped so malformed input never throws `SyntaxError`.
- **Genre filter (`genre`):** Restricts results to movies whose `genres` include the requested genre.
- **Release year bounds (`minYear`, `maxYear`):** Filters inclusive range (`$gte` / `$lte`). When both are supplied and `minYear > maxYear`, return **`400 Bad Request`**.
- **Combined filters:** All supplied filters (`q`, `genre`, year bounds) must hold simultaneously (`$and`).
- Results are ordered by `rating` descending (`{ rating: -1 }`).

### 3. Movie Creation — `POST /api/movies`
Body: `{ title, cast?, genres?, releaseYear, rating? }`
- Validates non-empty `title`, valid `releaseYear` (`1888`–`2100`), and `rating` within `0`–`10` (if provided).
- Invalid payloads must respond with **`400 Bad Request`**. Valid creations respond with **`201 Created`** and `{ movie }`.

### 4. Review Submission — `POST /api/movies/:id/reviews`
Body: `{ reviewerName, rating, comment? }`
- Validates `:id` as a valid MongoDB `ObjectId` (`400 Bad Request` if invalid, `404 Not Found` if missing).
- Validates non-empty `reviewerName` and `rating` in `1`–`10` (`400 Bad Request`).
- Prevents duplicate reviews by the same `reviewerName` (case-insensitive / trimmed equality check on the movie) with **`409 Conflict`**.
- Recalculates the movie's average `rating` (rounded to 1 decimal place) and returns **`201 Created`** with the updated `{ movie }`.

### 5. Per-IP Fixed-Window Rate Limiting
Applied to `/api/movies/search`, `POST /api/movies`, and `POST /api/movies/:id/reviews`:
- Isolates counters per client IP address (`X-Forwarded-For` / `req.ip`) and supports the injectable `now` clock helper from `createApp`.
- Emits standard response headers on handled requests:
  - `X-RateLimit-Limit`
  - `X-RateLimit-Remaining`
- Rejects traffic exceeding `maxRequests` within `windowMs` with **`429 Too Many Requests`** and sets a positive integer `Retry-After` header (in seconds).
- Resets quota cleanly once the window expires.

---

## Running & Testing

```bash
npm test
```

Ensure `MONGO_URI` (or test database configuration used by Vitest) points to a reachable MongoDB instance when running outside BuildGrid containers. Inside BuildGrid, MongoDB and preview services are managed automatically.

---

## Locked (Read-Only) Paths

You **cannot modify** these paths during the assessment:
- `README.md`
- `test/**`
- `frontend/**`
- `package.json`, `package-lock.json`
- `buildgrid.json`

New helper files may be added under `backend/**`.
