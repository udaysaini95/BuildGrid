# MovieDB — Express & MongoDB Search API

**Difficulty:** `EASY` · **Time Limit:** `40 minutes` · **Verification Suite:** `5 automated tests`  
**Stack:** Node.js, Express, MongoDB, Mongoose, Vitest, Supertest

---

## Overview

MovieDB is a movie catalog and review REST API backed by MongoDB (via Mongoose) with an interactive preview storefront. Use the file explorer on the left to inspect `backend/` modules (`models/`, `controllers/`, `routes/`, `middleware/`, `utils/`).

Your goal is to diagnose and fix search filtering, input validation, duplicate-review protection, and per-IP fixed-window rate limiting so that all **5 verification tests** pass without modifying any locked files.

---

## Data Model (`Movie`)

| Field | Type | Rules & Notes |
| --- | --- | --- |
| `title` | `String` | Required, non-empty, trimmed, indexed |
| `cast` | `String[]` | Trimmed actor names |
| `genres` | `String[]` | Trimmed genre strings |
| `releaseYear` | `Number` | Required integer (`1888`–`2100`) |
| `rating` | `Number` | Average score `0`–`10` (default `0`, rounded to 2 decimals via `Math.round(avg * 100) / 100`) |
| `reviews` | `Review[]` | `{ reviewerName (required, trimmed), rating (1–10), comment }` |

---

## API Contracts & Expected Responses

### Error Response Format
All `4xx` / `5xx` responses return JSON with an `error` message:

```json
{
  "error": "Descriptive validation or conflict message"
}
```

---

### 1. List All Movies — `GET /api/movies`

Returns the entire catalog sorted by `rating` descending, then `releaseYear` descending, then `title` ascending.

- **`200 OK` Response:**
```json
{
  "movies": [
    {
      "_id": "66f1a2b3c4d5e6f7a8b9c0d1",
      "title": "Inception",
      "cast": ["Leonardo DiCaprio", "Joseph Gordon-Levitt"],
      "genres": ["Sci-Fi", "Thriller"],
      "releaseYear": 2010,
      "rating": 8.8,
      "reviews": []
    }
  ],
  "total": 1
}
```

---

### 2. Search & Filter Movies — `GET /api/movies/search`

Rate-limited per client IP. Supports combinable query parameters:

| Query Param | Type | Behavior |
| --- | --- | --- |
| `q` | `string` | Trimmed, case-insensitive partial match against `title` OR `cast` array elements. Regex special characters (`(`, `)`, `[`, `+`, `*`, `?`, `.`) must be safely escaped. |
| `genre` | `string` | Trimmed exact genre match inside `genres`. |
| `minYear` | `integer` | Inclusive lower bound (`releaseYear >= minYear`). |
| `maxYear` | `integer` | Inclusive upper bound (`releaseYear <= maxYear`). |

- All provided filters apply simultaneously (`$and` semantics), sorted by `{ rating: -1, releaseYear: -1, title: 1 }`.
- **`200 OK` Response:** `{ "movies": [...], "total": <number> }`
- **`400 Bad Request`:** Non-integer `minYear` / `maxYear`, or `minYear > maxYear`:
```json
{
  "error": "minYear cannot exceed maxYear"
}
```

---

### 3. Create Movie — `POST /api/movies`

Rate-limited per client IP.

- **Request Body:**
```json
{
  "title": "Interstellar",
  "cast": ["Matthew McConaughey", "Anne Hathaway"],
  "genres": ["Sci-Fi", "Drama"],
  "releaseYear": 2014,
  "rating": 8.7
}
```
- **Validation Rules:**
  - `title`: required non-empty string after `.trim()`.
  - `releaseYear`: required integer in `[1888, 2100]`.
  - `rating` (optional): finite number in `[0, 10]`.
- **`201 Created` Response:**
```json
{
  "movie": {
    "_id": "66f1a2b3c4d5e6f7a8b9c0d2",
    "title": "Interstellar",
    "cast": ["Matthew McConaughey", "Anne Hathaway"],
    "genres": ["Sci-Fi", "Drama"],
    "releaseYear": 2014,
    "rating": 8.7,
    "reviews": []
  }
}
```
- **`400 Bad Request` Response:** `{ "error": "..." }`

---

### 4. Add Movie Review — `POST /api/movies/:id/reviews`

Rate-limited per client IP.

- **Request Body:**
```json
{
  "reviewerName": "Alice",
  "rating": 9,
  "comment": "Brilliant score and pacing."
}
```
- **Validation & Deduplication Rules:**
  - `:id` must be a valid MongoDB `ObjectId` -> **`400`** otherwise; missing movie -> **`404`**.
  - `reviewerName`: required non-empty trimmed string; `rating`: number in `[1, 10]` -> **`400`** otherwise.
  - Prevents duplicate reviews by the same `reviewerName` (trimmed, case-insensitive comparison against existing `movie.reviews`) -> **`409 Conflict`**.
  - Recalculates `movie.rating` as the mean across all reviews rounded to 2 decimal places.
- **`201 Created` Response:**
```json
{
  "movie": {
    "_id": "66f1a2b3c4d5e6f7a8b9c0d2",
    "title": "Interstellar",
    "rating": 9,
    "reviews": [
      {
        "reviewerName": "Alice",
        "rating": 9,
        "comment": "Brilliant score and pacing."
      }
    ]
  }
}
```
- **`409 Conflict` Response:**
```json
{
  "error": "Reviewer has already reviewed this movie"
}
```

---

### 5. Per-IP Fixed-Window Rate Limiting

Applies to `GET /api/movies/search`, `POST /api/movies`, and `POST /api/movies/:id/reviews`.

- Supports `createApp({ rateLimitMax, rateLimitWindowMs, now })` clock injection.
- Extracts client IP from `X-Forwarded-For` (first comma-separated entry, trimmed) or falls back to `req.ip`.
- **Headers emitted on every rate-limited response:**
  - `X-RateLimit-Limit`: configured max requests per window
  - `X-RateLimit-Remaining`: requests left (`>= 0`)
- **`429 Too Many Requests` (when requests in current window exceed limit):**
  - Additional Header: `Retry-After: "<integer seconds >= 1>"`
```json
{
  "error": "Too many requests, please retry later"
}
```
- Counters reset once `now() >= windowResetAt`.

---

## Running & Testing

```bash
npm test
```

Inside BuildGrid containers, MongoDB and preview services are managed automatically. New files may be created under `backend/**`.

---

## Locked (Read-Only) Paths

- `README.md`
- `test/**`
- `frontend/**`
- `package.json`, `package-lock.json`
- `buildgrid.json`
