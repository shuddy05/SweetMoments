# Task 005: Orders, atomic slot booking and holds

Read `docs/CONTEXT.md`, `docs/API.md` (sections 1, 6 and 9), `docs/PRD.md` (sections 5.3, 5.4, 5.6, 16, 17) and `docs/PROGRESS.md` first. This is the riskiest task in the project. Correctness matters more than speed, and every rule below needs a test.

## Goal
A customer or guest can create an order. The server re-prices it, books capacity atomically on every production line (all lines or none), holds the slots for 10 minutes, and the order can be tracked, listed and cancelled. Expired holds are reclaimed lazily and by a cleanup route. **Payment is not in this task** (that is task 006), so orders stay `PENDING_PAYMENT`.

## Before you start (the human does this)
Add two new values to `api/.env`, generated with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`, each different: `ORDER_TOKEN_SECRET` and `CRON_SECRET`.

## Do this

### 1. Env, phone helper and order numbers
- Add `ORDER_TOKEN_SECRET` and `CRON_SECRET` to `src/config/env.ts` (required in production) and to `api/.env.example`.
- A phone normaliser in `src/lib/phone.ts`: accepts `+234XXXXXXXXXX`, `234XXXXXXXXXX` and `0XXXXXXXXXX` (11 digits) and returns `+234...`. Accept other valid international `+` numbers unchanged. Reject anything else with `VALIDATION_ERROR`. Stored phone numbers are always in this normalised form (WhatsApp links depend on it).
- Order numbers: `SM-YYMMDD-XXXX` in Lagos date, where `XXXX` is 4 random characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no look-alike characters). On a unique-constraint collision, retry up to 5 times.

### 2. `POST /api/v1/orders` (public or logged-in, `RL_HOLD`, fail closed)
Body: `items` (same shape as the pricing preview), `contact` (`name`, `email`, `phone`), `fulfilment`, `zoneId?`, `deliveryAddress?`, `slotDate`, `slotWindow`, `expectedTotal` (required), `notes?`.

Do everything inside **one interactive Prisma transaction** (set an explicit timeout, for example 15 seconds, because the database is remote):
1. Re-price with the existing pricing service. If the total differs from `expectedTotal`, return **409 `PRICE_CHANGED`** with the new total in `details`, and create nothing.
2. `DELIVERY` requires an active `zoneId` and a `deliveryAddress`. `PICKUP` ignores both.
3. The chosen window must start at or after the pricing result's `earliestSlotStart`, otherwise **409 `LEAD_TIME_NOT_MET`**. It must not be in the past and must be within 90 days.
4. Group the lines by production line. For each line, `units` is the sum of line quantities. Process lines **in a fixed order** (`CAKES`, `HOT_PASTRIES`, `CHILLED`) so concurrent orders cannot deadlock.
5. For each line: make sure a `Slot` row exists for (date, window, line) using the default capacity (`createMany` with `skipDuplicates`). Then **reclaim expired holds for that slot** and **book atomically**, with these two statements inside the transaction (parameterised, with `now` injected):
   - Reclaim, in one statement:
     ```sql
     WITH released AS (
       UPDATE "SlotBooking" SET status = 'RELEASED'
       WHERE "slotId" = $1 AND status = 'HELD' AND "expiresAt" <= $2
       RETURNING quantity
     )
     UPDATE "Slot" SET booked = booked - COALESCE((SELECT SUM(quantity) FROM released), 0)
     WHERE id = $1
     ```
   - Book (check the affected row count):
     ```sql
     UPDATE "Slot" SET booked = booked + $units
     WHERE id = $1 AND NOT "isBlocked" AND booked + $units <= capacity
     ```
     If zero rows are updated, look up the slot: blocked means **409 `SLOT_BLOCKED`**, otherwise **409 `SLOT_FULL`**. Throw, so the whole transaction rolls back and no earlier line stays booked.
6. Create the `Order` (`PENDING_PAYMENT`, `UNPAID`, normalised phone, totals), its `OrderItem` rows with snapshots (name, size name, unit price, quantity, resolved selections as `[{group,name,priceDelta}]`, message, notes), one `SlotBooking` per line (`HELD`, `expiresAt` = now + 10 minutes, `quantity` = units), and an `OrderStatusEvent` for `PENDING_PAYMENT`. If the request is logged in, set `userId`.
7. **Active-hold cap per IP (outside the transaction, before it starts):** at most 3 unexpired unpaid holds per IP, tracked in Upstash with a sorted set `holds:ip:<ip>` (member = order ID, score = expiry in milliseconds). Before booking, remove entries with a score below now and count the rest, and reject with 429 `RATE_LIMITED` (and a clear message) if it is 3 or more. After the order is created, add the new order. If the transaction fails, add nothing. Remove an order's entry when it is cancelled or expires. If Redis is unreachable, return 503.
8. **Response (201):** the order (number, status, payment status, items, totals, slot date and window, fulfilment, `holdExpiresAt`). **For a guest** (no valid user token) also return `accessToken`: a JWT signed with `ORDER_TOKEN_SECRET`, claims `sub` = order ID and `typ` = `order`, valid for 24 hours. It must be rejected by `requireAuth` and must not work as a user token.

### 3. Reading and tracking orders
- `GET /api/v1/orders` (customer): own orders, newest first, paginated.
- `GET /api/v1/orders/:id`: allowed for the owning customer **or** a valid order token for that same order ID. Otherwise 404 (never 403, so IDs cannot be probed).
- `GET /api/v1/orders/track?orderNumber=&email=` (public, `RL_AUTH` keyed by IP and email): returns only `orderNumber`, `status`, `paymentStatus`, slot date and window, fulfilment, item summaries (name, size, quantity) and the status timeline. A wrong order number or wrong email returns the same 404.

### 4. Cancelling: `POST /api/v1/orders/:id/cancel` (owner or order token)
- `PENDING_PAYMENT`: always allowed. Mark the order `CANCELLED`, mark its `HELD` bookings `RELEASED`, decrement `Slot.booked` for each, remove the IP-cap entry, and write a status event. All in one transaction.
- `PAID` or `ACCEPTED`: allowed only if the slot window starts at least 48 hours from now. Set `CANCELLED`, release the bookings, and write an event with the note "refund required". Do not touch payments (task 006 handles refunds). Otherwise **409** with a message telling the customer to contact the bakery.
- Any other status: 409.

### 5. Cleanup route: `POST /api/v1/internal/cron/cleanup`
- Requires header `x-cron-secret` equal to `CRON_SECRET`, compared in constant time. Otherwise 401. Not rate limited by the normal limiters.
- Does: release expired `HELD` bookings (decrementing `Slot.booked`) and cancel `PENDING_PAYMENT` orders whose bookings have all expired (with a status event, and remove IP-cap entries); delete `OtpCode` rows that are expired or consumed more than 1 day ago; delete `RefreshToken` rows that expired or were revoked more than 7 days ago.
- Returns counts of what it changed. It must be safe to run repeatedly and concurrently.
- Add a daily cron entry to a `vercel.json` in `api/` that calls it (documentation of intent is enough; deployment comes later).

### 6. Docs
Update `docs/API.md` sections 6 and 9 with the final shapes. Update `docs/PROGRESS.md`, including a note for task 006: **a payment can arrive after its holds expired**; confirmation must check that the order's bookings are still `HELD`, and if they were released, try to re-book or flag for refund.

## Tests required (each is a separate test)
- Happy path: guest order, cake and pastry together, correct totals, two `SlotBooking` rows, `booked` incremented per line, status event, guest `accessToken` returned.
- Logged-in order has `userId` and no guest token.
- **Concurrency:** a slot with capacity 3 (use a `Slot` row override on a far-future date), 10 parallel single-unit orders: exactly 3 succeed, 7 fail with `SLOT_FULL`, and `booked` ends at exactly 3.
- **All or nothing:** an order whose cake line fits but whose pastry line is full fails, and the cake slot's `booked` is unchanged.
- Expired holds are reclaimed: an old order's holds expire (set `expiresAt` in the past), a new order takes the freed capacity, the old bookings become `RELEASED`, and `booked` is correct.
- `SLOT_BLOCKED`, `LEAD_TIME_NOT_MET`, past date, more than 90 days ahead.
- `PRICE_CHANGED` creates no order, no bookings and does not change `booked`.
- Delivery without an address or zone is rejected. Phone normalisation cases (`0803...`, `234803...`, `+234803...`, junk rejected).
- Order number format and collision retry (inject a forced collision).
- IP hold cap: the 4th unpaid order from the same IP in 10 minutes returns 429.
- Guest token rejected by `requireAuth`, a user token cannot read another user's order (404), an order token cannot read a different order (404).
- Track endpoint: right pair works, wrong email and wrong number both return the identical 404.
- Cancel: pending cancel releases capacity and the IP-cap entry. Paid order inside 48 hours is refused. Paid order outside 48 hours is cancelled with the refund note.
- Cleanup: requires the secret (wrong or missing returns 401), releases expired holds, cancels stale pending orders, is idempotent on a second run, and removes old OTP and refresh token rows.

Time-dependent tests must inject the clock. Fixtures use a unique prefix and are cleaned up afterwards. **While developing, run only the relevant test file** (for example `npx vitest run tests/orders.test.ts`) and run the full suite once at the end.

## Do not
- Do not build payment, Paystack, email sending, cart, design-request or admin endpoints.
- Do not change the Prisma schema. If you think it needs a change, stop and report.
- Do not add libraries without asking.
- Do not commit anything.

## Checklist (all must be true)
- [ ] All tests pass with real output in the report, including the concurrency test.
- [ ] Manual check: create a guest order for a cake plus a pastry, track it by number and email, cancel it, and show `booked` returning to its starting value.
- [ ] Type-check, lint and build pass.
- [ ] No raw string-built SQL: every query is parameterised.
- [ ] `docs/API.md` and `docs/PROGRESS.md` updated.

## Report back with
- Test, type-check, lint and build output, and the list of test names.
- The final SQL for reclaim and booking, and how you verify the affected row count.
- A trimmed create-order request and response.
- Any deviation from this brief, and why.
