# ShopGrid — E-Commerce & Cart Management Platform

**Difficulty:** `MEDIUM` · **Time Limit:** `60 minutes` · **Verification Suite:** `26 automated tests`  
**Stack:** Node.js, Express, MongoDB, Mongoose, React, JWT, bcrypt, Vitest, Supertest, React Testing Library

---

## Overview

ShopGrid is a full-stack e-commerce storefront with catalog filtering, category aggregations, authenticated shopping carts, promotional coupon redemption, atomic stock checkout, and a synchronized React UI (`CartDrawer`, `useProductSearch`, `App`). Use the file explorer on the left to inspect `backend/` and `frontend/src/`.

Fix all authentication, search/pagination, cart concurrency/IDOR, checkout/coupon integrity, and React state synchronization issues so all **26 tests** pass.

---

## Core Data Models

| Model | Key Fields | Notes |
| --- | --- | --- |
| `User` | `name`, `email` (unique lowercase), `passwordHash`, `role` (`USER` \| `ADMIN`) | `bcrypt` hashed passwords |
| `Product` | `name`, `description`, `category`, `priceCents`, `stock` (`>= 0`), `sku`, `active` | Prices stored in **integer cents**; index `{ category: 1, priceCents: 1, _id: 1 }` |
| `Cart` | `userId` (unique), `items: [{ productId, quantity }]` | One cart per user |
| `Coupon` | `code` (uppercase unique), `discountType` (`PERCENT` \| `FIXED_CENTS`), `value`, `minSubtotalCents`, `expiresAt`, `active`, `usedBy: ObjectId[]` | Tracks per-user redemption |
| `Order` | `userId`, `items`, `subtotalCents`, `discountCents`, `totalCents`, `couponCode`, `status` | Snapshot of item names and integer unit prices |

---

## Error Response Contract

```json
{
  "error": "Human-readable error message",
  "code": "ERROR_CODE"
}
```

---

## API Contracts & Expected Responses

### 1. Authentication — `/api/auth` & `authenticate` Middleware
Pass `Authorization: Bearer <token>` on authenticated routes.

- **`POST /api/auth/register`** — `{ name, email, password }` -> **`201 Created`**:
```json
{
  "token": "<jwt>",
  "user": { "id": "...", "name": "Alice", "email": "alice@example.com", "role": "USER" }
}
```
- **`POST /api/auth/login`** — `{ email, password }`:
  - **`200 OK`:** `{ "token": "<jwt>", "user": { "id": "...", "name": "...", "email": "...", "role": "USER" } }`
  - **`401 Unauthorized`:** Invalid email or wrong password (`bcrypt.compare` failure).
- **JWT Verification:** Signature and `exp` expiration must be verified using `JWT_SECRET`; tampered, unsigned, or expired tokens return **`401`**.

---

### 2. Products, Search, Pagination & Stats — `/api/products`

- **`GET /api/products?q=&category=&minPrice=&maxPrice=&page=1&limit=10&sortBy=`**
  - `q`: case-insensitive, regex-escaped partial match across `name` and `description`.
  - `category`: exact category filter combined with `q` and price range (`minPrice`/`maxPrice` as `$gte`/`$lte`) via `$and`.
  - Deterministic sort tie-breaker (`_id: 1`) prevents pagination duplicates across pages.
  - **`200 OK` Response:**
```json
{
  "items": [
    {
      "_id": "...",
      "name": "Mechanical Keyboard",
      "description": "Tactile switches",
      "category": "Electronics",
      "priceCents": 10000,
      "stock": 12,
      "sku": "KB-01",
      "active": true
    }
  ],
  "total": 1,
  "page": 1,
  "limit": 10,
  "totalPages": 1
}
```
  - **`400 Bad Request`:** Negative/invalid prices or `minPrice > maxPrice`.

- **`GET /api/products/stats`** — MongoDB aggregation (`$match` -> `$group` -> `$project` -> `$sort`) over active products:
```json
{
  "categories": [
    {
      "category": "Electronics",
      "productCount": 4,
      "totalStock": 35,
      "avgPriceCents": 8250
    }
  ]
}
```

- **`GET /api/products/:id`** — Returns `{ "product": { ... } }` (`400` invalid ObjectId, `404` missing).

---

### 3. Shopping Cart (`/api/cart`, Authenticated)
Always derives ownership from `req.user.id` (never trusts client `userId` params/body/headers).

**Standard Cart Response Shape (`GET`, `POST`, `PATCH`, `DELETE`):**
```json
{
  "items": [
    {
      "productId": "66f1...",
      "product": { "_id": "66f1...", "name": "Keyboard", "priceCents": 5000, "stock": 5 },
      "quantity": 2,
      "lineTotalCents": 10000
    }
  ],
  "subtotalCents": 10000,
  "itemCount": 2
}
```

- **`GET /api/cart`** -> `200 OK` (returns empty `{ items: [], subtotalCents: 0, itemCount: 0 }` if no cart yet).
- **`POST /api/cart/items`** — `{ productId, quantity }`:
  - Increments/merges quantity if `productId` already exists in the cart (including under concurrent `Promise.all` requests — never duplicates lines).
  - **`400`:** invalid ObjectId or non-integer / `<= 0` quantity.
  - **`404`:** product missing or inactive.
  - **`409`:** resulting quantity exceeds `product.stock` (`code: "INSUFFICIENT_STOCK"`).
- **`PATCH /api/cart/items/:productId`** — `{ quantity }`:
  - Sets **exact** line quantity (`quantity === 0` deletes item); negative/non-integer returns **`400`**; exceeding `stock` returns **`409`**.
- **`DELETE /api/cart/items/:productId`** — Removes line item and returns updated `{ items, subtotalCents, itemCount }`.

---

### 4. Checkout, Coupons & Orders (`/api/checkout`, `/api/orders`, Authenticated)

- **`POST /api/checkout`** — Body: `{ couponCode? }` (client-submitted totals/prices are ignored):
  - **`201 Created` Response:**
```json
{
  "order": {
    "_id": "...",
    "userId": "...",
    "items": [
      { "productId": "...", "name": "Keyboard", "unitPriceCents": 5000, "quantity": 2 }
    ],
    "subtotalCents": 10000,
    "discountCents": 2000,
    "totalCents": 8000,
    "couponCode": "SAVE20",
    "status": "CONFIRMED"
  }
}
```
  - **Pricing & Coupons:**
    - `PERCENT`: integer cents discount (no floating-point drift), `FIXED_CENTS`: exact cents, always capped so `0 <= discountCents <= subtotalCents`.
    - Inactive, expired (`expiresAt <= now`), or below `minSubtotalCents` coupons fail with **`400`**.
    - Single-use per user enforced atomically (`usedBy: { $ne: userId }` + `$addToSet`) -> **`409`** (`"COUPON_ALREADY_USED"`) if already redeemed.
  - **Inventory & Rollback:**
    - Deducts each item atomically with condition `stock: { $gte: item.quantity }`.
    - Under concurrent checkouts, insufficient stock fails with **`409`** (`"INSUFFICIENT_STOCK"`) and rolls back any earlier item stock decrements + coupon claim from the same checkout attempt.
    - Empties the user's cart upon order creation.

- **`GET /api/orders`** -> **`200 OK`:** `{ "orders": [...] }` sorted newest first.

---

### 5. React Frontend Requirements (`frontend/src/`)
- **`useProductSearch.js`:** Executes one `/api/products` request per filter/query state without triggering infinite `useEffect` re-fetch loops.
- **`App.jsx` & `CartDrawer.jsx`:**
  - Keeps `<span data-testid="cart-subtotal">` (formatted e.g. `$100.00`) and line items synced with the backend cart response.
  - When a cart API mutation fails (e.g., `409`), rolls back optimistic UI changes and displays an error inside an accessible `role="alert"` element.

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
