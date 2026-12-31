# ShopGrid — E-Commerce & Cart Management Platform

**Difficulty:** `MEDIUM` · **Time Limit:** `60 minutes` · **Verification Suite:** `26 automated tests`  
**Stack:** Node.js, Express, MongoDB, Mongoose, React, JWT, bcrypt, Vitest, Supertest, React Testing Library

---

## Overview

ShopGrid is a full-stack e-commerce storefront with catalog filtering, category aggregations, authenticated shopping carts, promotional coupon redemption, atomic inventory checkout, and a live React drawer UI.

You are inheriting a working project skeleton containing authentication defects, query/pagination flaws, cart duplication and IDOR gaps, non-atomic checkout & coupon reuse issues, and React state/effect bugs. Your goal is to satisfy all **26 automated backend and frontend tests**.

---

## Repository Structure

```text
ecommerce-cart/
├── backend/
│   ├── app.js                         # Express app mounting auth, products, cart, checkout
│   ├── previewSeed.js                 # Sample products/coupons for live preview
│   ├── config/constants.js            # JWT secret & configuration defaults
│   ├── controllers/
│   │   ├── authController.js
│   │   ├── productController.js
│   │   ├── cartController.js
│   │   └── checkoutController.js
│   ├── middleware/
│   │   ├── auth.js                    # Bearer JWT verification
│   │   └── errorHandler.js            # Structured error responses
│   ├── models/
│   │   ├── User.js
│   │   ├── Product.js
│   │   ├── Cart.js
│   │   ├── Coupon.js
│   │   └── Order.js
│   ├── routes/
│   │   ├── authRoutes.js
│   │   ├── productRoutes.js
│   │   ├── cartRoutes.js
│   │   └── checkoutRoutes.js
│   ├── services/
│   │   └── pricingService.js          # Integer-cent totals & coupon calculation
│   └── utils/
│       ├── appError.js
│       ├── asyncHandler.js
│       └── escapeRegex.js
├── frontend/
│   └── src/
│       ├── App.jsx                    # Catalog, filters, checkout controls
│       ├── api/client.js              # API client helpers
│       ├── components/CartDrawer.jsx  # Synchronized cart UI drawer
│       └── hooks/useProductSearch.js  # Search & filter fetch hook
└── test/                              # Verification suite (locked)
    ├── auth.test.js
    ├── cart.test.js
    ├── checkout.test.js
    ├── frontend.test.jsx
    └── products.test.js
```

---

## Core Data Models

- **`User`:** `name`, `email` (unique, lowercase), `passwordHash`, `role` (`USER` | `ADMIN`).
- **`Product`:** `name`, `description`, `category`, `priceCents` (integer cents), `stock` (`>= 0`), `sku`, `active`. Indexed on `{ category: 1, priceCents: 1, _id: 1 }`.
- **`Cart`:** `userId` (unique per user), `items: [{ productId, quantity }]`.
- **`Coupon`:** `code` (uppercase unique), `discountType` (`PERCENT` | `FIXED_CENTS`), `value`, `minSubtotalCents`, `expiresAt`, `active`, `usedBy: ObjectId[]`.
- **`Order`:** `userId`, `items: [{ productId, name, unitPriceCents, quantity }]`, `subtotalCents`, `discountCents`, `totalCents`, `couponCode`, `status`.

---

## API Specification & Business Rules

### 1. Authentication (`/api/auth`, `backend/middleware/auth.js`)
- `POST /api/auth/register` — Creates user account and returns JWT.
- `POST /api/auth/login` — Validates credentials against hashed password (`bcrypt`); wrong credentials return **`401`**.
- **JWT Middleware (`authenticate`):** Must cryptographically verify signature and token expiration against `JWT_SECRET` (never trust unverified decoded payloads); invalid/tampered/expired tokens return **`401`**.

### 2. Product Catalog, Search & Aggregations (`/api/products`)
- `GET /api/products` — Supports `q`, `category`, `minPrice`, `maxPrice`, `page`, `limit`, `sort`:
  - `q` matches `name` or `description` case-insensitively with escaped regex metacharacters.
  - `q` + `category` + price bounds (`minPrice` / `maxPrice` -> `$gte` / `$lte`) combine via `$and`.
  - Pagination uses deterministic sort tie-breakers (`_id: 1`) so equal-price items never duplicate or shift across pages.
- `GET /api/products/stats` — Aggregates active product counts and total stock metrics grouped by `category` (`$group`).
- `GET /api/products/:id` — Returns single product (`400` invalid ObjectId, `404` missing).

### 3. Shopping Cart (`/api/cart`, authenticated)
All cart operations strictly scope to `req.user.id` (rejecting/ignoring client-supplied user identifiers to prevent IDOR).
- `GET /api/cart` — Returns populated items plus `subtotalCents` and `itemCount`.
- `POST /api/cart/items` (`{ productId, quantity }`):
  - Invalid ObjectId -> **`400`**; unknown product -> **`404`**.
  - Quantity must be a positive integer (`>= 1`, integer) -> **`400`** otherwise.
  - Exceeding available product `stock` -> **`409`**.
  - Adding a product already in the cart merges/increments its quantity without creating duplicate line items — including under concurrent `Promise.all` requests.
- `PATCH /api/cart/items/:productId` (`{ quantity }`):
  - Replaces line quantity cleanly (setting `quantity === 0` removes the item); enforces stock ceiling (`409`).
- `DELETE /api/cart/items/:productId`:
  - Removes line item and recalculates `subtotalCents` and `itemCount`.

### 4. Checkout, Coupons & Inventory (`/api/checkout`, `/api/orders`, authenticated)
- `POST /api/checkout` (`{ couponCode? }`):
  - Computes `subtotalCents`, `discountCents`, and `totalCents` strictly server-side from database prices in **integer cents** (never trusting client-submitted totals and avoiding floating-point drift).
  - **Coupons:** Validates `active === true`, unexpired `expiresAt`, and `subtotalCents >= minSubtotalCents` (**`400`** on invalid condition). Applies `PERCENT` (rounded cleanly to integer cents) or `FIXED_CENTS`, capped so `discountCents <= subtotalCents`.
  - **Single-use coupon per user:** Tracks redemption in `Coupon.usedBy` atomically (`409` if already redeemed by user).
  - **Atomic stock deduction:** Deducts inventory conditionally (`stock >= qty`). Under concurrent checkouts, only capacity-valid orders succeed (**`409`** on insufficient stock; `stock` never goes negative). If any later item in a multi-item order lacks stock, earlier stock decrements roll back cleanly.
- `GET /api/orders` — Lists authenticated user's order history.

### 5. React Storefront (`frontend/src/`)
- `useProductSearch`: Fetches cleanly per query/filter update without infinite `useEffect` loops.
- `CartDrawer` & `App`: Synchronize rendered line items and server-computed totals on add/update/remove; roll back optimistic UI changes and surface an alert (`role="alert"`) when an API mutation rejects (e.g., `409`).

---

## Running & Testing

```bash
npm test
```

Vitest uses `test/helpers/globalSetup.js` and `MONGODB_URI` / `TEST_MONGO_URI` automatically inside BuildGrid.

---

## Locked (Read-Only) Paths

You **cannot modify** these paths during the assessment:
- `README.md`
- `test/**`
- `frontend/index.html`, `frontend/src/main.jsx`
- `vitest.config.js`, `package.json`, `package-lock.json`
- `buildgrid.json`

New files may be added under `backend/**` and `frontend/src/**`.
