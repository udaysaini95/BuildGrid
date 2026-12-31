# PulseFeed — Social Media, Feeds & Notifications Platform

**Difficulty:** `HARD` · **Time Limit:** `60 minutes` · **Verification Suite:** `29 automated tests`  
**Stack:** Node.js, Express, MongoDB, Mongoose Aggregation, React, JWT, Vitest, Supertest, React Testing Library

---

## Overview

PulseFeed is a full-stack social networking application supporting user profiles, follow graphs, posts, likes, comments, personalized feeds, activity summaries, real-time notifications, moderation, multi-keyword search, and a React frontend.

You are inheriting a codebase with concurrency bugs in follow/like mutations, MongoDB aggregation pipeline duplicates, feed leakage of soft-deleted/unfollowed posts, authorization/ownership gaps, async error-handling issues, debounce utility defects, stale React interval closures, and out-of-order search race conditions. Fix all issues so all **29 verification tests** pass.

---

## Repository Structure

```text
social-feed/
├── backend/
│   ├── app.js                                  # Express app & routers
│   ├── previewSeed.js                          # Preview feed seed data
│   ├── config/constants.js                     # JWT config
│   ├── controllers/
│   │   ├── adminController.js
│   │   ├── authController.js
│   │   ├── feedController.js
│   │   ├── followController.js
│   │   ├── notificationController.js
│   │   ├── postController.js
│   │   ├── searchController.js
│   │   └── userController.js
│   ├── middleware/
│   │   ├── auth.js                             # authenticate + requireRole
│   │   └── errorHandler.js                     # Central error formatter
│   ├── models/
│   │   ├── User.js
│   │   ├── Follow.js
│   │   ├── Post.js
│   │   └── Notification.js
│   ├── routes/
│   │   ├── adminRoutes.js
│   │   ├── authRoutes.js
│   │   ├── notificationRoutes.js
│   │   ├── postRoutes.js
│   │   ├── searchRoutes.js
│   │   └── userRoutes.js
│   ├── services/
│   │   └── feedService.js                      # Personalized aggregation feed
│   └── utils/
│       ├── appError.js
│       ├── asyncHandler.js
│       ├── debounce.js
│       └── escapeRegex.js
├── frontend/
│   └── src/
│       ├── App.jsx
│       ├── api/client.js
│       ├── components/NotificationsPanel.jsx
│       ├── components/SearchUsersPanel.jsx
│       └── hooks/useDebounce.js
└── test/                                       # Verification suite (locked)
    ├── feedAggregation.test.js
    ├── follows.test.js
    ├── frontend.test.jsx
    ├── notifications.test.js
    ├── postsLikes.test.js
    └── searchAndPagination.test.js
```

---

## Core Data Models

- **`User`:** `username` (lowercase unique), `displayName`, `email`, `passwordHash`, `bio`, `role` (`USER` | `ADMIN`), `followersCount`, `followingCount`.
- **`Follow`:** Unique `{ followerId, followingId }` relationship edge.
- **`Post`:** `authorId`, `content`, `tags[]`, `likes: ObjectId[]`, `likeCount`, `comments: [{ authorId, body }]`, `isDeleted`, `deletedAt`.
- **`Notification`:** `recipientId`, `actorId`, `type` (`FOLLOW` | `LIKE` | `COMMENT`), `postId`, `read` (`Boolean`).

---

## API Specification & Business Rules

### 1. Social Graph — Follow & Unfollow (`/api/users`)
- `POST /api/users/:id/follow` (authenticated):
  - Rejects self-follow with **`400 Bad Request`**.
  - Idempotent & concurrency-safe: simultaneous follow requests must create at most one `Follow` record, keep `followersCount` / `followingCount` accurate, and emit a `FOLLOW` notification without duplicating relationships.
- `DELETE /api/users/:id/follow` (authenticated):
  - Removes follow relationship and decrements counters accurately without driving counts negative.

### 2. Posts, Likes, Comments & Soft Deletion (`/api/posts`)
- `POST /api/posts` — Validates non-empty trimmed `content` (`400` on empty) and creates post (`201`).
- `POST /api/posts/:id/like` — Atomically prevents duplicate likes (including concurrent `Promise.all` requests), keeps `likeCount` synchronized with unique `likes.length`, and emits a `LIKE` notification.
- `DELETE /api/posts/:id/like` — Uses `$pull` atomically and keeps `likeCount` synced.
- `POST /api/posts/:id/comments` — Adds comment to active post; returns **`404`** if post does not exist or has `isDeleted: true`.
- `DELETE /api/posts/:id` — Soft-deletes (`isDeleted: true`); rejects non-owners with **`403 Forbidden`**.
- **Async Error Handling:** Invalid `ObjectId`s and rejected controller promises must propagate cleanly to `errorHandler` instead of hanging or leaking unhandled rejections.

### 3. Personalized Feed & Activity (`/api/feed`, `/api/users/me/activity`, `/api/admin`)
- `GET /api/feed` (authenticated):
  - Includes only active (`isDeleted: false`) posts authored by followed users or the authenticated user.
  - Uses MongoDB aggregation cleanly so posts with multiple comments/likes return a single aggregated feed item with accurate `commentCount` (no `$unwind` duplicate rows).
- `GET /api/users/:username` — Profile view excludes soft-deleted posts.
- `GET /api/users/me/activity` — Aggregates post, follower, and unread notification stats resiliently (`Promise.allSettled`).
- `DELETE /api/admin/posts/:id` — Protected by `requireRole("ADMIN")` (`403` for `USER`, `200` for `ADMIN`).

### 4. Notifications (`/api/notifications`, authenticated)
- `GET /api/notifications/unread-count` — Counts strictly `{ recipientId: req.user.id, read: false }`.
- `PATCH /api/notifications/:id/read` — Enforces notification recipient ownership (`403` otherwise).
- `PATCH /api/notifications/read-all` — Marks read **only** for `req.user.id` without affecting other users.

### 5. Search, Pagination & Debounce (`/api/search`, `backend/utils/debounce.js`)
- `GET /api/search?q=&page=&limit=`:
  - Tokenizes whitespace-separated keywords using `$and` across `User` and active `Post` records (token order independent), escaping regex metacharacters safely.
  - Excludes `isDeleted: true` posts.
  - Paginates using deterministic tie-breaking sort (`_id` tie-breaker) so items are never skipped or duplicated across pages.
- `debounce(fn, delayMs)`:
  - Resets pending timer on rapid invocations, preserves caller `this` context and latest arguments (`fn.apply(this, args)`), and supports `.cancel()` to abort pending execution cleanly.

### 6. React Frontend (`frontend/src/`)
- `NotificationsPanel`: Polling interval uses current state reliably (no stale closure); "Mark All Read" updates items and sets unread badge to `0`.
- `SearchUsersPanel`: Discards out-of-order stale search responses cleanly (e.g., request ID tracking / `AbortController`).
- `App`: Optimistic like mutations roll back cleanly and display an error alert when the backend rejects.

---

## Running & Testing

```bash
npm test
```

---

## Locked (Read-Only) Paths

You **cannot modify** these paths during the assessment:
- `README.md`
- `test/**`
- `frontend/index.html`, `frontend/src/main.jsx`
- `vitest.config.js`, `package.json`, `package-lock.json`
- `buildgrid.json`

New files may be added under `backend/**` and `frontend/src/**`.
