# PulseFeed — Social Media, Feeds & Notifications Platform

**Difficulty:** `HARD` · **Time Limit:** `60 minutes` · **Verification Suite:** `29 automated tests`  
**Stack:** Node.js, Express, MongoDB, Mongoose Aggregation, React, JWT, Vitest, Supertest, React Testing Library

---

## Overview

PulseFeed is a full-stack social network supporting follow graphs, posts, likes, comments, personalized feeds, user activity summaries, admin moderation, notifications, multi-keyword search, debouncing utilities, and a live React frontend. Use the file explorer on the left to navigate `backend/` and `frontend/src/`.

Fix all concurrency, aggregation, authorization, error-handling, debounce, and React UI synchronization issues so all **29 tests** pass.

---

## Core Data Models

| Model | Key Fields | Notes |
| --- | --- | --- |
| `User` | `username` (lowercase unique), `displayName`, `email`, `passwordHash`, `bio`, `role` (`USER` \| `ADMIN`), `followersCount`, `followingCount` | Counts kept in sync with `Follow` edges |
| `Follow` | `followerId`, `followingId` | Unique directional follow edge |
| `Post` | `authorId`, `content`, `tags[]`, `likes: ObjectId[]`, `likeCount`, `comments: [{ authorId, body }]`, `isDeleted`, `deletedAt` | Soft deletion via `isDeleted: true` |
| `Notification` | `recipientId`, `actorId`, `type` (`FOLLOW` \| `LIKE` \| `COMMENT`), `postId`, `read` (`Boolean`) | Emitted on social interactions |

---

## Error Response Contract

```json
{
  "error": "Error message",
  "code": "ERROR_CODE"
}
```
Invalid MongoDB `ObjectId`s and async controller rejections must forward through Express error middleware cleanly (`400` / appropriate `4xx` JSON, never hanging or crashing).

---

## API Contracts & Expected Responses

### 1. Follow Graph — `/api/users/:id/follow` (Authenticated)
- **`POST /api/users/:id/follow`**
  - Rejects self-follow (`followerId === targetId`) with **`400`**.
  - Idempotent & safe under concurrent `Promise.all` requests: creates at most one `Follow` edge, increments counters once, emits `FOLLOW` notification once, and responds **`201`** (new follow) or **`200`** (already following):
```json
{ "followed": true }
```
- **`DELETE /api/users/:id/follow`** -> Deletes edge, decrements counters safely (`>= 0`), responds **`200`**:
```json
{ "followed": false }
```

---

### 2. Posts, Likes, Comments & Moderation

- **`POST /api/posts`** (Authenticated) — `{ content, tags? }`:
  - Rejects empty/whitespace `content` with **`400`**.
  - **`201 Created`:** `{ "post": { "_id": "...", "content": "...", "authorId": { "username": "...", "displayName": "..." }, "likeCount": 0, "comments": [], "isDeleted": false } }`
- **`POST /api/posts/:id/like`** & **`DELETE /api/posts/:id/like`** (Authenticated):
  - Rejects missing or `isDeleted: true` posts with **`404`**.
  - Uses atomic `$ne` + `$addToSet` / `$pull` so concurrent `Promise.all` likes add a user strictly once and keep `likeCount` synchronized; emits `LIKE` notification (except when liking own post).
  - **`200 OK`:** `{ "post": { ... } }`
- **`POST /api/posts/:id/comments`** (Authenticated) — `{ body }`:
  - Rejects soft-deleted (`isDeleted: true`) or missing posts with **`404`**.
- **`DELETE /api/posts/:id`** (Authenticated):
  - Soft-deletes own post (`isDeleted: true`); rejects non-owners with **`403 Forbidden`**.
- **`DELETE /api/admin/posts/:id`** (`requireRole("ADMIN")`):
  - Returns **`403 Forbidden`** for regular `USER` tokens; soft-deletes post for `ADMIN` (**`200`**).

---

### 3. Personalized Feed, Profile & Activity Summary

- **`GET /api/feed?page=1&limit=10`** (Authenticated)
  - Returns only non-deleted posts authored by users the caller follows **plus** the caller's own active posts.
  - MongoDB aggregation pipeline must compute `commentCount` accurately **without** duplicating feed items when a post has multiple comments or likes.
  - **`200 OK` Response:**
```json
{
  "items": [
    {
      "_id": "...",
      "content": "Shipping Feed v2",
      "tags": ["release"],
      "likes": [],
      "likeCount": 2,
      "commentCount": 3,
      "authorId": { "_id": "...", "username": "dev_aria", "displayName": "Aria" },
      "createdAt": "2026-01-01T00:00:00.000Z"
    }
  ],
  "total": 1,
  "page": 1,
  "limit": 10,
  "totalPages": 1
}
```

- **`GET /api/users/:username`** -> **`200 OK`:**
```json
{
  "profile": {
    "id": "...",
    "username": "dev_aria",
    "displayName": "Aria",
    "followersCount": 4,
    "followingCount": 2,
    "postsCount": 5
  }
}
```
(`postsCount` excludes `isDeleted: true` posts.)

- **`GET /api/users/me/activity`** (`getUserActivitySummary` via `Promise.allSettled`):
```json
{
  "activity": {
    "postsCount": 5,
    "followersCount": 4,
    "followingCount": 2,
    "unreadNotificationsCount": 1,
    "highlights": { "score": 100 }
  }
}
```
(If the optional async probe fails, summary fields still resolve cleanly with `highlights: null`.)

---

### 4. Notifications — `/api/notifications` (Authenticated)

- **`GET /api/notifications`** -> `200 OK`: `{ "notifications": [...] }`
- **`GET /api/notifications/unread-count`** -> `200 OK` (counts only `recipientId: req.user.id` and `read: false`):
```json
{ "unreadCount": 3 }
```
- **`PATCH /api/notifications/:id/read`** — Enforces `notification.recipientId === req.user.id` (**`403`** otherwise); **`200 OK`:** `{ "notification": { ..., "read": true } }`.
- **`PATCH /api/notifications/read-all`** — Scoped strictly to `req.user.id` (must not affect other users); **`200 OK`:** `{ "updatedCount": <number> }`.

---

### 5. Search, Pagination & `debounce` Utility

- **`GET /api/search?q=&page=1&limit=10`**
  - Splits `q` by whitespace into multiple keywords and matches records containing **all** tokens (`$and` semantics across `username`/`displayName`/`bio` for users and `content`/`tags` for active posts, regardless of keyword order).
  - Safely escapes regex metacharacters (`escapeRegex`).
  - Excludes `isDeleted: true` posts.
  - Uses deterministic tie-breaking sort (`_id: 1` / `_id: -1`) so pagination never skips or duplicates items across page boundaries.
  - **`200 OK` Response:** `{ "users": [...], "posts": [...], "totalPosts": <number>, "page": 1, "limit": 10 }`

- **`debounce(fn, delayMs)` (`backend/utils/debounce.js`):**
  - Clears prior timer on rapid invocations, forwards latest arguments and caller `this` binding via `fn.apply(this, args)`, and exposes `.cancel()` to abort pending execution cleanly.

---

### 6. React Frontend Requirements (`frontend/src/`)
- **`NotificationsPanel.jsx` / `App.jsx`:**
  - Polling refreshes `data-testid="unread-badge"` without stale interval closures.
  - Clicking **Mark All Read** updates rendered notification read state and sets `data-testid="unread-badge"` to `0`.
- **`SearchUsersPanel.jsx`:**
  - Cancels/ignores out-of-order slower responses so earlier queries (e.g., `alpha`) never overwrite newer queries (e.g., `beta`).
- **Optimistic Like Toggle (`App.jsx`):**
  - Rolls back liked status + `likeCount` and displays an error banner (`role="alert"`) when the like API returns an error.

---

## Running & Testing

```bash
npm test
```

New helper files may be added under `backend/**` and `frontend/src/**`.

---

## Locked (Read-Only) Paths

- `README.md`
- `test/**`
- `frontend/index.html`, `frontend/src/main.jsx`
- `vitest.config.js`, `package.json`, `package-lock.json`
- `buildgrid.json`
