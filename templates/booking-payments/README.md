# SeatVault — Transactional Booking & Payment Engine

**Difficulty:** `HARD` · **Time Limit:** `75 minutes` · **Verification Suite:** `32 automated tests`  
**Stack:** Node.js, Express, MongoDB (Replica Set ACID Transactions), Mongoose, React, JWT, Vitest, Supertest, React Testing Library

---

## Overview

SeatVault is an event ticketing, seat reservation, and payment processing platform designed around high-concurrency inventory contention and ACID database transactions.

You are inheriting a production-style codebase with race conditions on seat locking, broken MongoDB session propagation and transaction error handling, missing payment idempotency and gateway retry rules, incomplete refund calculation tiers, authorization bugs, and React UI synchronization flaws. Fix all issues so all **32 verification tests** pass.

---

## Repository Structure

```text
booking-payments/
├── backend/
│   ├── app.js                             # Express entrypoint
│   ├── previewSeed.js                     # Preview events seed
│   ├── config/constants.js                # JWT settings
│   ├── controllers/
│   │   ├── authController.js
│   │   ├── bookingController.js
│   │   ├── eventController.js
│   │   └── paymentController.js
│   ├── middleware/
│   │   ├── auth.js                        # JWT verification & requireRole
│   │   └── errorHandler.js
│   ├── models/
│   │   ├── User.js
│   │   ├── Event.js
│   │   ├── Booking.js
│   │   └── PaymentTransaction.js
│   ├── routes/
│   │   ├── authRoutes.js
│   │   ├── bookingRoutes.js
│   │   ├── eventRoutes.js
│   │   └── paymentRoutes.js
│   ├── services/
│   │   ├── bookingService.js              # Transactional reservation & cancellation
│   │   ├── paymentService.js              # Idempotent charge & gateway retries
│   │   └── refundService.js               # Tiered refund calculation
│   └── utils/
│       ├── appError.js
│       ├── asyncHandler.js
│       └── mockPaymentGateway.js          # Deterministic payment gateway (locked)
├── frontend/
│   └── src/
│       ├── App.jsx                        # Seat map, checkout, booking list UI
│       └── api/client.js
└── test/                                  # Verification suite (locked)
    ├── bookingConcurrency.test.js
    ├── cancellationsAndAuth.test.js
    ├── frontend.test.jsx
    ├── paymentsIdempotency.test.js
    └── transactionsRollback.test.js
```

---

## Core Data Models & Gateway Behavior

- **`Event`:** `title`, `venue`, `eventDate`, `seatLabels[]`, `takenSeats[]`, `totalSeats`, `availableSeats`, `priceCents`, `currency`, `status` (`ACTIVE` | `CANCELLED`).
- **`Booking`:** `userId`, `eventId`, `seats[]`, `quantity`, `totalCents`, `status` (`PENDING` | `CONFIRMED` | `CANCELLED` | `FAILED`), `paymentStatus` (`UNPAID` | `SUCCEEDED` | `FAILED` | `REFUNDED`), `idempotencyKey`. Partial unique index on `{ userId, idempotencyKey }`.
- **`PaymentTransaction`:** `bookingId`, `userId`, `amountCents`, `refundedCents`, `currency`, `paymentToken`, `providerTxId`, `providerRefundId`, `idempotencyKey`, `status` (`PENDING` | `SUCCEEDED` | `FAILED` | `REFUNDED`). Unique index on `{ userId, idempotencyKey }`.

### Deterministic Mock Payment Gateway (`backend/utils/mockPaymentGateway.js` — locked)
- `tok_decline*` -> Throws non-retryable `402` (`retryable: false`).
- `tok_flaky_<N>*` -> Throws retryable `503` (`retryable: true`) on first `N` attempts for a key, then succeeds.
- `tok_always_transient*` -> Always throws retryable `503` (`retryable: true`).
- Any other token -> Succeeds deterministically.

---

## API Specification & Business Rules

### 1. Bookings & Atomic Concurrency (`/api/bookings`, authenticated)
- `POST /api/bookings` (`{ eventId, seats, paymentToken?, idempotencyKey? }`):
  - Validates non-empty array of **distinct** valid `seatLabels` belonging to the event (**`400`** otherwise).
  - Enforces atomic conditional updates: checks `availableSeats >= seats.length` and `takenSeats: { $nin: seats }` so two overlapping `Promise.all` requests can never double-book a seat or drive `availableSeats` below `0` (**`409 Conflict`** on contention/insufficient inventory).
  - Honors `idempotencyKey` scoped to `req.user.id` so concurrent duplicate booking requests return the same booking without double-deducting inventory.
  - Propagates the active MongoDB `ClientSession` (`{ session }`) into every query/write inside the transaction, awaits `abortTransaction()` on any failure (including mid-flight errors or declined payments), never confirms a booking if payment fails, and never responds with `2xx` when a transaction fails.
- `GET /api/bookings` & `GET /api/bookings/:id` — Strictly scoped to owning user (**`403`** on non-owner detail lookup).

### 2. Payments & Idempotency (`/api/payments`, authenticated)
- `POST /api/payments/initiate` & `POST /api/payments/confirm` (`{ bookingId, paymentToken, idempotencyKey }`):
  - Enforces booking ownership (**`403`** if another user's booking) and state validity (`PENDING`/`UNPAID` only — re-paying `CONFIRMED` or `CANCELLED` returns **`409`**).
  - Enforces `idempotencyKey` uniqueness (including under overlapping `Promise.all` payment confirmations) so the gateway is charged **at most once** per key.
  - Retries `retryable: true` transient gateway errors (`503`) up to bounded attempts; immediately aborts on `retryable: false` declines (`402`) without extra charge calls.
  - Persists `FAILED` `PaymentTransaction` status while keeping booking unconfirmed on decline; updates both `PaymentTransaction` (`SUCCEEDED`) and `Booking` (`CONFIRMED` / `paymentStatus: "SUCCEEDED"`) atomically on success.

### 3. Cancellations & Tiered Refunds (`POST /api/bookings/:id/cancel`, `refundService.js`)
- Rejects double cancellation (**`409 Conflict`**) without inflating event inventory twice.
- Executes cancellation, seat restoration (`$pull` + `$inc availableSeats`), refund transaction update, and booking status transition inside one ACID transaction so mid-transaction errors roll back completely.
- **Tiered Refund Policy (`calculateRefundCents(totalCents, eventDate, now)`):**
  - `>= 48 hours` before `eventDate`: **100%** of `totalCents`
  - `>= 24 hours` and `< 48 hours` before `eventDate`: **50%** of `totalCents` (integer cents floor)
  - `< 24 hours` before `eventDate`: **0%** (`0` cents), while still restoring seats atomically

### 4. Authentication & Admin Inventory (`/api/auth`, `/api/events`)
- Rejects expired or malformed JWT Bearer tokens with **`401 Unauthorized`**.
- `PATCH /api/events/:id/inventory` (`ADMIN` role only -> **`403`** for `USER`):
  - Concurrently safe capacity adjustment that rejects reductions pushing `totalSeats` below currently taken seats (**`409 Conflict`**).

### 5. React Seat Selector (`frontend/src/App.jsx`)
- Disables checkout submit button while a request is in flight to block double-clicks.
- Clears stale `selectedSeats` whenever switching active events.
- Keeps remaining seat counts, status badges, and error alerts synchronized after payment failures and cancellations.

---

## Running & Testing

```bash
npm test
```

Vitest automatically starts a single-node MongoDB Replica Set via `test/helpers/globalSetup.js` so multi-document ACID transactions execute cleanly.

---

## Locked (Read-Only) Paths

You **cannot modify** these paths during the assessment:
- `README.md`
- `test/**`
- `frontend/index.html`, `frontend/src/main.jsx`
- `backend/utils/mockPaymentGateway.js`
- `vitest.config.js`, `package.json`, `package-lock.json`
- `buildgrid.json`

New files may be added under `backend/**` and `frontend/src/**`.
