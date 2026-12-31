# SweetMoments API Specification (v1)

Base path: `/api/v1`. This file is the contract between `web` and `api`. If code and this file disagree, stop and ask. Details on rules live in `docs/CONTEXT.md` and `docs/PRD.md` (sections 5, 16 and 17).

## 1. Conventions

**Success:** `{ "data": ... }`. Lists add `{ "meta": { "page", "pageSize", "total" } }`.
**Error:** `{ "error": { "code": "STRING_CODE", "message": "Human readable", "details": {} } }`.
**Money:** integers in kobo. **Dates:** ISO 8601 in UTC; slot dates are `YYYY-MM-DD` in Africa/Lagos.
**IDs:** opaque strings (cuid).

**Auth levels**

| Level | Meaning |
|---|---|
| Public | No token |
| Token | Valid link token (quotes only) |
| Customer | Valid access token, any role |
| Staff | Access token with role STAFF or OWNER |
| Owner | Access token with role OWNER |

**Tokens:** the API returns `accessToken` (JWT, 15 minutes) and `refreshToken` (opaque random value, 30 days, rotated on every use) in the JSON body. It does not set cookies. The web app stores them in httpOnly cookies through its own Next.js route handlers and sends `Authorization: Bearer <accessToken>`. Tokens never go in localStorage.

**Error codes:** `VALIDATION_ERROR` (400), `UNAUTHENTICATED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409), `RATE_LIMITED` (429, with `Retry-After`), `EMAIL_NOT_VERIFIED` (403), `INVALID_OTP` (400), `OTP_EXPIRED` (400), `SLOT_FULL` (409), `SLOT_BLOCKED` (409), `LEAD_TIME_NOT_MET` (409), `PRICE_CHANGED` (409), `PAYMENT_FAILED` (402), `INTERNAL_ERROR` (500).

**Rate limit tags** (values from PRD 17.3 and 17.4; all also count toward the global 300/min per IP)

| Tag | Limit |
|---|---|
| `RL_AUTH` | 5/min per IP+email, 20/hour per IP |
| `RL_OTP_SEND` | 3 per 10 min per email, 10/hour per IP |
| `RL_OTP_VERIFY` | 10 per 10 min per IP (plus 5 attempts per code) |
| `RL_READ` | 120/min per IP |
| `RL_HOLD` | 10/min per IP, max 3 active holds per IP |
| `RL_PAY` | 5/min per IP |
| `RL_QUOTE` | 3/hour per IP, plus captcha |
| `RL_UPLOAD` | 10/hour per IP |
| `RL_ADMIN` | 60/min per user |
| none | Webhooks (signature protected) |

**Caching:** catalogue GETs send `Cache-Control: public, s-maxage=60, stale-while-revalidate=300` and an ETag. Everything else sends `private, no-store`.

## 2. Auth and account

| Method | Path | Auth | Limit | Notes |
|---|---|---|---|---|
| POST | `/auth/register` | Public | RL_AUTH | `{name,email,phone?,password}`. Always returns 202 with a generic message, whether or not the email exists. Sends an OTP by email. |
| POST | `/auth/verify-email` | Public | RL_OTP_VERIFY | `{email,code}`. On success marks the email verified and returns tokens. |
| POST | `/auth/resend-otp` | Public | RL_OTP_SEND | `{email,purpose}`. Generic 202. 60-second cooldown. |
| POST | `/auth/login` | Public | RL_AUTH | `{email,password}`. Returns tokens and the user. 403 `EMAIL_NOT_VERIFIED` if unverified. |
| POST | `/auth/refresh` | Public | RL_AUTH | `{refreshToken}`. Rotates the token. Reuse of a revoked token revokes all of that user's tokens. |
| POST | `/auth/logout` | Public | RL_AUTH | `{refreshToken}`. Revokes it. |
| POST | `/auth/forgot-password` | Public | RL_OTP_SEND | `{email}`. Generic 202. |
| POST | `/auth/reset-password` | Public | RL_OTP_VERIFY | `{email,code,newPassword}`. Revokes all refresh tokens. |
| GET | `/me` | Customer | none | Current user. |
| PATCH | `/me` | Customer | none | `{name?,phone?}`. |
| GET, POST | `/me/addresses` | Customer | none | List, create. |
| PATCH, DELETE | `/me/addresses/:id` | Customer | none | Own addresses only. |

Password rules: at least 10 characters. Passwords are hashed with bcrypt.

## 3. Catalogue (public, cached)

| Method | Path | Notes |
|---|---|---|
| GET | `/categories` | Ordered by `sortOrder`. |
| GET | `/products` | Filters below. Returns items, `meta`, and `facets`. |
| GET | `/products/:slug` | Full detail with sizes, options, allergens, lead time. 404 if inactive. |
| GET | `/delivery-zones` | Active zones with fees. |

`GET /products` query: `category` (slug), `type` (CAKE, PASTRY, CHILLED), `dietary` (repeatable), `flavour`, `minPrice`, `maxPrice` (kobo), `q`, `sort` (`popular`, `newest`, `price_asc`, `price_desc`), `page`, `pageSize` (default 12, max 48). Unknown parameters return `VALIDATION_ERROR`. Response includes `facets`: `{ categories: [{slug,count}], dietary: [{tag,count}], types: [{type,count}] }` computed under the current filters.

**Option groups and selection rules** (enforced by pricing and order creation, and used by the UI):

| Group | Selection | Required |
|---|---|---|
| `FLAVOUR`, `FILLING`, `FROSTING`, `VARIANT` | Exactly one | Yes, if the product has any options in that group |
| `ADD_ON` | Zero or more | No |

The option with `isDefault: true` is preselected, and each required group has exactly one default whose `priceDelta` is 0. Options are ordered by `sortOrder`. Product detail returns `isDefault` and `sortOrder` on every option. A product whose name fixes a flavour (for example a red velvet cake) offers that flavour as the default at no extra cost, and never charges extra for its own named flavour.

## 4. Pricing and slots

| Method | Path | Auth | Limit | Notes |
|---|---|---|---|---|
| POST | `/pricing/preview` | Public | RL_READ | Re-prices cart lines on the server. Works for guest carts. `Cache-Control: private, no-store`. |
| GET | `/slots/availability` | Public | RL_READ | `?from=YYYY-MM-DD&to=YYYY-MM-DD&lines=CAKES,HOT_PASTRIES&minLeadHours=48`. Ignores expired holds. `Cache-Control: private, no-store`. |

`POST /pricing/preview` body: `{ items: [{ productId, sizeId, quantity, selections?: [optionId], messageOnCake? }], fulfilment?, zoneId?, expectedTotal? }`.

- `quantity` is an integer from 1 to 50. `messageOnCake` is allowed only on `CAKE` products (max 40 chars, trimmed).
- Missing required option groups (`FLAVOUR`, `FILLING`, `FROSTING`, `VARIANT`) are filled with the group's default and returned in `resolvedSelections`.
- `deliveryFee` is the active zone's fee when `fulfilment` is `DELIVERY` (missing or inactive zone returns `VALIDATION_ERROR`), otherwise `0`.
- Response: `{ data: { lines: [{ index, productId, name, sizeName, quantity, unitPrice, lineTotal, resolvedSelections: [{ optionId, group, name, priceDelta }], productionLine, leadTimeHours, earliestSlotStart }], subtotal, deliveryFee, total, earliestSlotStart, warnings: [{ code: "PRICE_CHANGED", message, newTotal }] } }`.

`GET /slots/availability` query: `from` and `to` are Lagos dates (`YYYY-MM-DD`, `to >= from`, max 31 days inclusive); `lines` is a comma-separated list of `CAKES`, `HOT_PASTRIES`, `CHILLED` (defaults to all three); `minLeadHours` is optional (integer `0` to `336`, default `0`).

- Response: `{ data: [{ date, windows: [{ window, start, end, lines: { [line]: { capacity, remaining, isBlocked, isAvailable } } }] }] }` for windows `MORNING` (`10:00`–`13:00`), `AFTERNOON` (`13:00`–`16:00`), and `EVENING` (`16:00`–`19:00`) in Africa/Lagos.

## 5. Cart (logged-in users)

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/cart` | Customer | Server cart with priced lines. |
| PUT | `/cart` | Customer | Replaces the cart contents. |
| POST | `/cart/merge` | Customer | Merges the guest cart items sent in the body into the server cart on login. |

Guest carts live in the browser and are never sent to the API except through `/pricing/preview` and order creation.

## 6. Orders and payments

| Method | Path | Auth | Limit | Notes |
|---|---|---|---|---|
| POST | `/orders` | Public or Customer | RL_HOLD | Validates, re-prices, books slots atomically, creates a `PENDING_PAYMENT` order with 10-minute holds. `Cache-Control: private, no-store`. |
| POST | `/orders/:id/pay` | Public (order access token) or Customer | RL_PAY | Initialises Paystack. Returns `authorizationUrl` and `reference`. |
| GET | `/payments/verify/:reference` | Public | RL_PAY | Fallback check after the Paystack redirect. Idempotent. |
| POST | `/payments/webhook/paystack` | Public | none | Verifies the signature on the raw body, records `PaymentWebhookEvent`, confirms the order. Idempotent. |
| GET | `/orders` | Customer | none | Own orders, newest first, paginated (`page`, `pageSize` default 12, max 48). |
| GET | `/orders/:id` | Customer or Order token | none | Owning customer or matching order token only; otherwise 404 (never 403). |
| GET | `/orders/track` | Public | RL_AUTH | `?orderNumber=&email=` (RL_AUTH keyed by IP + email). Returns order summary and status timeline only; wrong number or email returns identical 404. |
| POST | `/orders/:id/cancel` | Customer or Order token | none | `PENDING_PAYMENT` always allowed (releases holds and IP cap); `PAID`/`ACCEPTED` allowed until 48 hours before slot start (writes `"refund required"` event); other statuses or <48h return 409. |

`POST /orders` body: `{ items: [{ productId, sizeId, quantity, selections?: [optionId], messageOnCake?, notes? }], contact: { name, email, phone }, fulfilment, zoneId?, deliveryAddress?, slotDate, slotWindow, expectedTotal, notes? }`.

- `contact.phone` is normalised to E.164 (`+234...` for Nigerian `0...`, `234...`, `+234...`; other valid `+` international numbers preserved).
- `DELIVERY` requires an active `zoneId` and non-empty `deliveryAddress`; `PICKUP` ignores both.
- `slotDate` must be a valid Lagos `YYYY-MM-DD` date not in the past and within 90 days; window start must be at or after server-computed `earliestSlotStart`.
- Enforces max 3 active unpaid holds per IP (`holds:ip:<ip>` in Upstash Redis; 429 `RATE_LIMITED` when reached, 503 if Redis unavailable).
- Returns **201** with `{ data: { id, orderNumber, userId, contactName, contactEmail, contactPhone, status, paymentStatus, fulfilment, zoneId, deliveryAddress, slotDate, slotWindow, subtotal, deliveryFee, total, amountPaid, notes, holdExpiresAt, createdAt, items, timeline, accessToken? } }`. Guest orders include a 24-hour order-scoped JWT `accessToken` (`sub` = order ID, `typ` = `"order"`, signed with `ORDER_TOKEN_SECRET`, rejected by `requireAuth`); logged-in orders omit `accessToken`.
- Errors: `VALIDATION_ERROR` (400), `SLOT_FULL` (409), `SLOT_BLOCKED` (409), `LEAD_TIME_NOT_MET` (409), `PRICE_CHANGED` (409 with `{ expectedTotal, newTotal }`), `RATE_LIMITED` (429). Booking runs in a single interactive transaction in fixed line order (`CAKES`, `HOT_PASTRIES`, `CHILLED`); if any line fails, the entire transaction rolls back.

`GET /orders/track` response: `{ data: { orderNumber, status, paymentStatus, slotDate, slotWindow, fulfilment, items: [{ name, sizeName, quantity }], timeline: [{ status, note, createdAt }] } }`.

## 7. Custom design requests (quote flow)

| Method | Path | Auth | Limit | Notes |
|---|---|---|---|---|
| POST | `/uploads/design-signature` | Public | RL_UPLOAD | Returns Cloudinary signed-upload parameters limited to image types, 5 MB, and a private folder. Max 5 per request. |
| POST | `/design-requests` | Public | RL_QUOTE | Body fields per `DesignRequest`, `imageKeys[]`, and a captcha token. Returns the private `token`. Sends the confirmation email. |
| GET | `/design-requests/:token` | Token | RL_READ | Status, quote, messages, signed image URLs. |
| POST | `/design-requests/:token/messages` | Token | RL_QUOTE | `{body}`. |
| POST | `/design-requests/:token/accept` | Token | RL_PAY | Creates the order for the deposit, books the slot, returns the Paystack URL. 409 if the quote has expired. |
| POST | `/design-requests/:token/decline` | Token | RL_QUOTE | Marks it declined. |

## 8. Admin (Staff unless noted)

All admin routes use `RL_ADMIN`.

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/admin/overview` | Staff | Today's orders, revenue, pending actions, quotes awaiting reply. |
| GET | `/admin/orders` | Staff | Filters: `status`, `from`, `to`, `q`, pagination. |
| GET | `/admin/orders/:id` | Staff | Full order with items, payments, status events. |
| PATCH | `/admin/orders/:id/status` | Staff | `{status, note?}`. Writes an `OrderStatusEvent`, sends the status email. |
| GET | `/admin/production` | Staff | `?date=`. Items due per line and window, with notes and selections. |
| GET, POST | `/admin/products` | Staff / Owner | List and create. |
| GET, PATCH | `/admin/products/:id` | Staff / Owner | Edit, including sizes and options. |
| DELETE | `/admin/products/:id` | Owner | Archives (`isActive=false`), never hard deletes. |
| POST | `/admin/uploads/signature` | Staff | Cloudinary signature for product images. |
| GET, POST, PATCH | `/admin/categories` | Owner | Category management. |
| GET, POST, PATCH | `/admin/delivery-zones` | Owner | Zone and fee management. |
| GET | `/admin/slots` | Staff | `?from=&to=`. |
| PUT | `/admin/slots` | Owner | Bulk set capacity for a date range, window and line. |
| POST | `/admin/slots/block` | Owner | Block or unblock a date or window. |
| GET | `/admin/customers` | Staff | List with order counts. |
| GET | `/admin/customers/:id` | Staff | Detail and order history. |
| GET | `/admin/design-requests` | Staff | Filter by status. |
| GET | `/admin/design-requests/:id` | Staff | Detail with images and messages. |
| POST | `/admin/design-requests/:id/quote` | Staff | `{amount, depositPercent?, expiresAt?, ownerNotes?}`. Sets `QUOTED`, emails the customer. |
| POST | `/admin/design-requests/:id/messages` | Staff | Owner reply. |
| GET | `/admin/analytics` | Owner | `?from=&to=`. Revenue by day, top products, orders per day, average order value. |

## 9. Internal routes

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/internal/cron/cleanup` | Header `x-cron-secret` (constant-time) | Not rate limited. Releases expired `HELD` bookings (decrementing `Slot.booked`), cancels stale `PENDING_PAYMENT` orders (removing IP-cap entries and writing a status event), deletes `OtpCode` rows expired/consumed >1 day ago, deletes `RefreshToken` rows expired/revoked >7 days ago. Returns `{ data: { releasedBookings, cancelledOrders, deletedOtpCodes, deletedRefreshTokens } }`. Idempotent and concurrency-safe. |
| (outbound) | `POST <WEB_URL>/api/revalidate` | Shared secret | The API calls this after product, category or zone edits so the web cache refreshes. |

## 10. Health

`GET /health`: already built in task 001. Returns `{ "data": { "status": "ok", "db": true } }`, or 503 in the standard error format.
