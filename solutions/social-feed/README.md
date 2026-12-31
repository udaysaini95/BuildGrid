# PulseFeed — Reference Solution Guide

## Root Causes & Fixes Overview

| Area | Bug in Template | Reference Fix | Concept Covered |
| --- | --- | --- | --- |
| `backend/utils/asyncHandler.js` | Drops `fn(req, res, next)` Promise return value; rejected promises never reach Express `next(err)`. | `Promise.resolve(fn(req, res, next)).catch(next)`. | Express error middleware, unhandled Promise rejection safety |
| `backend/utils/debounce.js` | Missing `clearTimeout`, lost `this` binding, no-op `cancel()`. | Capture `context = this`, clear active timer, `fn.apply(context, args)`, implement `.cancel()`. | Closures, `this` binding, timers |
| `backend/middleware/auth.js` | `requireRole` ignores `req.user.role !== role`. | Enforce role comparison and forward `403 FORBIDDEN`. | RBAC middleware |
| `backend/controllers/followController.js` | Allows self-follow, races under `Promise.all`, skips `FOLLOW` notification, unfollow forgets counter decrements. | Self-follow guard (`400`), atomic `$setOnInsert` upsert + `11000` handling, `$inc` on upsert only, `findOneAndDelete` guard on unfollow (`O(1)` indexed writes). | Idempotency, concurrency, atomic counters |
| `backend/controllers/postController.js` | `likePost` uses `$push` (duplicates under concurrency), lacks `isDeleted: false` guard, misses notifications; `unlikePost` forgets `$inc: -1`; `addComment` allows deleted posts; `deleteOwnPost` lacks author check; self-engagement creates self-notifications. | Conditional atomic `findOneAndUpdate({ _id, isDeleted: false, likes: { $ne: userId } }, { $addToSet, $inc: 1 })`, `likes: userId` guard on unlike, `$ne` actor/author check for notifications, `403` ownership check. | Atomic update operators (`$addToSet`, `$pull`, `$inc`), IDOR protection |
| `backend/services/feedService.js` | `generateUserFeed` queries all posts including deleted ones, unwinds `$comments` causing row duplication, lacks `_id: -1` tie-breaker; `getUserActivitySummary` uses `Promise.all` (crashing when probe fails). | `$match: { authorId: { $in }, isDeleted: false }` first, remove comment `$unwind` and project `commentCount: { $size: "$comments" }`, sort `{ createdAt: -1, _id: -1 }`, switch `getUserActivitySummary` to `Promise.allSettled`. | MongoDB aggregation (`$match`, `$lookup`, `$size`), cursor/skip determinism, `Promise.allSettled` |
| `backend/controllers/notificationController.js` | `getUnreadCount` counts read items too; `markNotificationRead` lacks recipient ownership check; `markAllNotificationsRead` updates `{}` globally! | Filter `read: false`, enforce `notification.recipientId === req.user.id` (`403`), scope `updateMany` to `{ recipientId: req.user.id, read: false }`. | Tenant isolation, authorization |
| `backend/controllers/searchController.js` | Literal string match breaks partial & multi-word search, omits `escapeRegex`, returns soft-deleted posts, misses `_id` sort tie-breaker. | Tokenize whitespace -> `$and` of `$or` escaped case-insensitive regexes, force `isDeleted: false`, compound sort. | `$and`/`$or` query operators, ReDoS protection, stable pagination |
| `frontend/src/hooks/useDebounce.js` | `setTimeout` without returning `() => clearTimeout(timer)`. | Clear pending timeout inside `useEffect` cleanup. | React hooks cleanup, memory leaks |
| `frontend/src/components/NotificationsPanel.jsx` | Empty `[]` deps trap stale `token` & `unreadCount` inside `setInterval`; `handleMarkAllRead` skips local state sync. | Re-subscribe interval cleanly with `[token, pollIntervalMs]`, update read items & `unreadCount = 0` after `PATCH`. | Stale closures in React `useEffect` |
| `frontend/src/components/SearchUsersPanel.jsx` | Out-of-order search responses overwrite latest results. | Track `cancelled` boolean + `AbortController` cleanup. | Async race conditions in React |
| `frontend/src/App.jsx` | Optimistic like swallows errors without rollback or alert banner. | Snapshot `previousLikes`, restore state in `catch`, set error banner (`role="alert"`). | Optimistic UI rollback & error states |

## Time & Space Complexity
- **Feed Aggregation:** $O(k \log N)$ via compound index `{ authorId: 1, isDeleted: 1, createdAt: -1, _id: -1 }` followed by $O(\text{limit})$ `$lookup` (filter/sort pushed BEFORE `$lookup`).
- **Atomic Follow / Like:** $O(1)$ indexed unique/document operations with zero read-modify-write race windows.
