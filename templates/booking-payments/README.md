# SeatVault — Transactional Booking & Payment Engine

**Difficulty:** `HARD` · **Time Limit:** `75 minutes` · **Verification Suite:** `32 automated tests`  
**Stack:** Node.js, Express, MongoDB (Replica Set ACID Transactions), Mongoose, React, JWT, Vitest, Supertest, React Testing Library

---

## Overview

SeatVault is an event ticketing, seat reservation, and payment processing platform designed around overlapping concurrent bookings and multi-document MongoDB ACID transactions. Use the file explorer on the left to inspect `backend/` (`services/`, `controllers/`, `models/`, `middleware/`) and `frontend/src/`.

Fix all seat concurrency races, MongoDB session propagation & rollback defects, payment idempotency & retry bugs, tiered refund rules, authorization checks, and React seat-selector bugs so all **32 tests** pass.

---

## Core Data Models & Mock Gateway

| Model | Key Fields | Indexes & State |
| --- | --- | --- |
| `Event` | `title`, `venue`, `eventDate`, `seatLabels[]`, `takenSeats[]`, `totalSeats`, `availableSeats`, `priceCents`, `currency`, `status` (`ACTIVE` \| `CANCELLED`) | All prices in integer cents |
| `Booking` | `userId`, `eventId`, `seats[]`, `quantity`, `totalCents`, `status` (`PENDING` \| `CONFIRMED` \| `CANCELLED` \| `FAILED`), `paymentStatus` (`UNPAID` \| `SUCCEEDED` \| `FAILED` \| `REFUNDED`), `idempotencyKey` | Partial unique index on `{ userId, idempotencyKey }` |
| `PaymentTransaction` | `bookingId`, `userId`, `amountCents`, `refundedCents`, `currency`, `paymentToken`, `providerTxId`, `providerRefundId`, `idempotencyKey`, `status`, `failureReason` | Unique index on `{ userId, idempotencyKey }` |

### Mock Payment Gateway (`backend/utils/mockPaymentGateway.js` — Locked)
| `paymentToken` Pattern | Gateway Behavior |
| --- | --- |
| `tok_decline*` | Immediate failure (`statusCode: 402`, `code: "CARD_DECLINED"`, `retryable: false`) — **do not retry** |
| `tok_flaky_<N>*` | Fails first `N` attempts (`statusCode: 503`, `retryable: true`), then succeeds |
| `tok_always_transient*` | Always fails (`statusCode: 503`, `retryable: true`) |
| Any other valid token | Succeeds deterministically with `providerTxId` |

---

## Error Response Contract

```json
{
  "error": "Error message",
  "code": "ERROR_CODE"
}
```
Expired or malformed JWT Bearer tokens must be rejected with **`401 Unauthorized`**.

---

## API Contracts & Expected Responses

### 1. Bookings & Concurrency — `/api/bookings` (Authenticated)

- **`POST /api/bookings`**
  - Request headers/body: optional `Idempotency-Key` header (or `idempotencyKey` body field):
```json
{
  "eventId": "66f1...",
  "seats": ["A1", "A2"],
  "idempotencyKey": "req-key-123",
  "confirmImmediately": false,
  "paymentToken": "tok_visa"
}
```
  - **Rules & Invariants:**
    - Rejects empty array, duplicate seat labels (`["A1", "A1"]`), or seat labels not in `event.seatLabels` with **`400`**.
    - Locks seats atomically with `availableSeats >= seats.length` and `takenSeats: { $nin: seats }`. Overlapping concurrent `Promise.all` requests for the same seat let strictly **one** buyer succeed and return **`409 Conflict`** to losers; `availableSeats` must never become negative.
    - Enforces `idempotencyKey` per `req.user.id`: duplicate/concurrent requests return the existing booking (**`200 OK`** with `deduplicated: true`) instead of double-reserving seats.
    - Every query and write inside a transaction must receive `{ session }`, await `abortTransaction()` on any failure, never confirm a booking if `confirmImmediately` payment fails, and never return `2xx` on a rolled-back transaction.
  - **`201 Created` Response (`200 OK` when `deduplicated: true`):**
```json
{
  "booking": {
    "_id": "...",
    "userId": "...",
    "eventId": "...",
    "seats": ["A1", "A2"],
    "quantity": 2,
    "totalCents": 10000,
    "status": "PENDING",
    "paymentStatus": "UNPAID",
    "idempotencyKey": "req-key-123"
  },
  "deduplicated": false
}
```

- **`GET /api/bookings`** -> **`200 OK`:** `{ "bookings": [...] }` (caller's own bookings only).
- **`GET /api/bookings/:id`** -> **`200 OK`:** `{ "booking": { ... } }` (**`403 Forbidden`** if owned by another user).

---

### 2. Payments & Idempotency — `/api/payments` (Authenticated)

- **`POST /api/payments/initiate`** — `{ bookingId, idempotencyKey? }` (or `Idempotency-Key` header):
  - Rejects non-owner with **`403`** and invalid states (`CONFIRMED` / `CANCELLED`) with **`409`**.
  - **`201 Created`** (`200` if `deduplicated: true`): `{ "transaction": { ..., "status": "PENDING" }, "deduplicated": false }`

- **`POST /api/payments/confirm`** — `{ bookingId, paymentToken, idempotencyKey?, maxRetries? }` (or `Idempotency-Key` header):
  - Prevents paying for another user's booking (**`403`**) or re-paying an already `CONFIRMED` / `CANCELLED` booking (**`409`**).
  - Enforces `idempotencyKey` concurrency lock so simultaneous `Promise.all` confirmations call `mockPaymentGateway.charge` **at most once** and return `{ transaction, booking, deduplicated: true }`.
  - Retries `retryable: true` transient `503` errors cleanly within `maxRetries`; aborts immediately on `retryable: false` (`402`) without extra gateway charge calls, persisting `PaymentTransaction.status = "FAILED"` and `Booking.paymentStatus = "FAILED"` (while `Booking.status` remains unconfirmed).
  - **`200 OK` Response on Success:**
```json
{
  "transaction": {
    "_id": "...",
    "bookingId": "...",
    "amountCents": 10000,
    "status": "SUCCEEDED",
    "providerTxId": "tx_..."
  },
  "booking": {
    "_id": "...",
    "status": "CONFIRMED",
    "paymentStatus": "SUCCEEDED"
  },
  "deduplicated": false
}
```

---

### 3. Cancellations & Tiered Refunds — `POST /api/bookings/:id/cancel` (Authenticated)

- Rejects non-owner (**`403`**) and already-cancelled bookings (**`409`**) without double-restoring seats.
- Atomically inside a single transaction: sets `Booking.status = "CANCELLED"`, releases `seats` via `$pullAll` + `$inc availableSeats`, calculates refund tier (`calculateRefundCents(totalCents, eventDate, now)`), and refunds via `mockPaymentGateway.refund` when applicable. Any mid-transaction error rolls back both seat restoration and status changes.
- **Tiered Refund Schedule (`hoursBeforeEvent = (eventDate - now) / 3600000`):**
  - `hours >= 48`: **`100%`** of `totalCents`
  - `24 <= hours < 48`: **`50%`** of `totalCents` (`Math.floor(totalCents / 2)`)
  - `hours < 24`: **`0`** cents (seats are still released)
- **`200 OK` Response:**
```json
{
  "booking": { "_id": "...", "status": "CANCELLED", "paymentStatus": "REFUNDED" },
  "refundCents": 5000
}
```

---

### 4. Events & Admin Inventory — `/api/events`

- **`GET /api/events`** -> `200 OK`: `{ "events": [...] }`
- **`GET /api/events/:id`** -> `200 OK`: `{ "event": { ... } }`
- **`PATCH /api/events/:id/inventory`** (`ADMIN` role required — `403` for regular `USER`) — `{ delta }`:
  - Atomically adjusts `totalSeats` and `availableSeats`; concurrent reductions serialize safely and reject any delta that would lower `totalSeats` below `takenSeats.length` with **`409 Conflict`**.
  - **`200 OK` Response:** `{ "event": { ... } }`

---

### 5. React Frontend Requirements (`frontend/src/App.jsx`)
- Disables the submit button (`Book Selected`) while checkout is in flight to block duplicate clicks/submissions.
- Clears stale `selectedSeats` whenever switching the active event.
- Displays server errors (`role="alert"`) and keeps seat inventory & booking status badges (`CONFIRMED`, `CANCELLED`, etc.) synced after payment failures and cancellations.

---

## Running & Testing

```bash
npm test
```

Vitest manages an isolated MongoDB Replica Set automatically via `test/helpers/globalSetup.js`. New helper files may be added under `backend/**` and `frontend/src/**`.

---

## Locked (Read-Only) Paths

- `README.md`
- `test/**`
- `frontend/index.html`, `frontend/src/main.jsx`
- `backend/utils/mockPaymentGateway.js`
- `vitest.config.js`, `package.json`, `package-lock.json`
- `buildgrid.json`
