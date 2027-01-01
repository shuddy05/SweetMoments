# Task 006: Paystack payments and order confirmation

Read `docs/CONTEXT.md`, `docs/API.md` (sections 1, 6 and 9), `docs/PRD.md` (sections 5.5, 5.6, 16, 17), `docs/tasks/005-orders-and-booking.md` and `docs/PROGRESS.md` first. Money and inventory are involved, so every rule below needs a test. Paystack runs in **test mode only**.

## Goal
A customer or guest can pay for a `PENDING_PAYMENT` order through Paystack. A verified payment confirms the order exactly once, confirms the slot bookings, and sends emails. Late, duplicate, mismatched and forged payments are handled safely.

## Before you start (the human does this)
1. Create a Paystack account and stay in **test mode**. Copy the test secret key (starts with `sk_test_`).
2. Add `PAYSTACK_SECRET_KEY` to `api/.env`. Never paste it into chat.
3. Webhooks need a public URL, so during local development use the verify endpoint (below) for the manual check. The webhook itself is tested with signed payloads.

## Do this

### 1. Env and Paystack client
- Add `PAYSTACK_SECRET_KEY` to `src/config/env.ts` (required in production) and `api/.env.example`. The callback URL is `${WEB_ORIGIN}/checkout/result`.
- `src/services/paystack.ts`: a small client behind an **interface** (`initializeTransaction`, `verifyTransaction`) using `fetch` with a 10-second timeout (`AbortController`). Check Paystack's current API docs for the endpoints, headers and response fields. Tests inject a fake implementation, so no test ever calls Paystack. The secret key must never appear in logs, errors or responses.

### 2. `POST /api/v1/orders/:id/pay` (order token or owning customer, `RL_PAY`, fail closed)
- The order must be `PENDING_PAYMENT`, otherwise 409.
- **Hold handling.** The order's bookings normally still have status `HELD`. An expired but not yet reclaimed `HELD` booking still holds its capacity, so it is valid. If any booking is `RELEASED`, re-book those lines with the same atomic booking statement as task 005, in one transaction (all or nothing). If capacity is gone, return 409 `SLOT_FULL` and leave the order pending.
- **Extend the holds:** set every `HELD` booking's `expiresAt` to now + 30 minutes, but never later than 60 minutes after the order's `createdAt`. This gives bank-transfer customers time to finish. If the order is older than 60 minutes, do not extend (return 409 `HOLD_EXPIRED`, asking the customer to start a new order).
- Generate a unique payment `reference` (at least 16 random characters, for example `SM-<orderNumber>-<random>`), create a `Payment` row (`FULL`, `UNPAID`, amount = order total), then call Paystack to initialise with: the order's contact email, amount in kobo, currency NGN, the reference, the callback URL, and metadata with the order ID and order number.
- Respond with `{ authorizationUrl, reference, holdExpiresAt }`. If Paystack fails or times out, return 502 `PAYMENT_FAILED` and leave the order unchanged (mark the new `Payment` row `FAILED`).

### 3. Confirmation logic (`src/services/payments.ts`), used by both the webhook and verify
One function `confirmPayment(reference, paidAmount, currency, now)`. **It must be idempotent and safe under concurrency:**
1. Inside a transaction, lock the order row (`SELECT ... FOR UPDATE`) and load the `Payment` by reference. Unknown reference: do nothing, return not found.
2. If the `Payment` is already `PAID`: do nothing (idempotent success).
3. If `paidAmount` differs from `Payment.amount` or the currency is not NGN: do **not** confirm. Add an `OrderStatusEvent` note "payment amount mismatch, needs review", and return a mismatch result.
4. Mark the `Payment` `PAID` with `paidAt`, and add its amount to `Order.amountPaid`.
5. If the order is `PENDING_PAYMENT` and every booking is `HELD`: set the order `PAID` and `paymentStatus` `PAID`, set the bookings to `CONFIRMED`, add a status event, and remove the order from the IP hold-cap set.
6. If the order is `PENDING_PAYMENT` but some booking is `RELEASED`: try to re-book those lines atomically. If that succeeds, confirm as in step 5. If capacity is gone, set the order `CANCELLED` with `paymentStatus` `PAID` and a status event "payment received after the slot was lost, refund required".
7. If the order is already `CANCELLED` (or any status other than `PENDING_PAYMENT`) when a payment arrives: keep the order as it is, record the payment, and add a status event "payment received for a cancelled order, refund required". If a **second** successful payment arrives for an order that is already paid, record it the same way with "duplicate payment, refund required".
8. **After the transaction commits**, send emails (see below). Email failures are logged (without personal data) and never fail the confirmation.

### 4. `POST /api/v1/payments/webhook/paystack` (public, signature-protected, no IP limiter)
- **Raw body:** mount this route **before** the JSON body parser, using `express.raw({ type: "application/json" })`. The signature is computed over the exact raw bytes.
- Verify `x-paystack-signature` as HMAC-SHA512 of the raw body with `PAYSTACK_SECRET_KEY`, compared in constant time. Missing or wrong signature: 401, and **nothing is stored or changed**.
- Parse the JSON only after the signature check. Build `providerEventId` as `<event>:<data.id>` (fall back to `<event>:<data.reference>` if there is no `data.id`). Insert a `PaymentWebhookEvent`. If it already exists with `processedAt` set, return 200 and do nothing. If it exists with `processedAt` null, process it again (so Paystack's retries can complete a failed run).
- Handle `charge.success` by calling `confirmPayment`. Ignore all other events with 200. Set `processedAt` only after processing succeeds. If processing throws, return 500 so Paystack retries.
- Return 200 quickly. Emails are awaited with a 5-second cap, because background work after the response is not reliable on serverless.

### 5. `GET /api/v1/payments/verify/:reference` (public, `RL_PAY`)
- Call Paystack's verify endpoint for the reference. If the transaction succeeded, run `confirmPayment` (the same function), so verify and webhook can race safely.
- Respond with `{ status, orderNumber, orderStatus, paymentStatus }`. Unknown reference: 404. Paystack unreachable: 502.

### 6. Emails (`src/services/email.ts`)
- Order confirmation to the customer: order number, items with sizes and selections, totals, delivery or pickup details, slot date and window, and a tracking link `${WEB_ORIGIN}/orders/track`.
- New-order notification to `OWNER_EMAIL`: order number, items, slot, contact details, notes.
- Plain, simple HTML. Escape all user-provided text in the HTML. In development with no Brevo key, keep the existing console fallback.

### 7. Docs
Update `docs/API.md` sections 6 and 9 with the final shapes. Update `docs/PROGRESS.md`. Record these decisions there: holds are 10 minutes at order creation, extended to 30 minutes when payment starts, never beyond 60 minutes from order creation (this resolves the bank-transfer question). Note that **refunds are manual in the Paystack dashboard for v1**, and orders marked "refund required" need the owner's attention (a later admin task will list them).

## Tests required (each its own test, using a fake Paystack client and real HMAC signatures)
- Init: creates a `Payment`, extends holds to now + 30 minutes capped at 60 minutes from creation, returns the authorisation URL. Non-pending order returns 409. Order older than 60 minutes returns `HOLD_EXPIRED`.
- Init re-books released holds when capacity is free, and returns `SLOT_FULL` without changing anything when it is not.
- Paystack failure or timeout returns 502 and leaves the order unchanged.
- Webhook success: order `PAID`, bookings `CONFIRMED`, `amountPaid` set, IP hold-cap entry removed, both emails sent once.
- Forged or missing signature: 401 and no database changes at all.
- **Raw body:** a body with unusual whitespace and key order still verifies, proving the signature uses raw bytes.
- Duplicate webhook: processed once, one confirmation, one set of emails.
- **Concurrency:** two simultaneous webhook calls and a verify call for the same reference result in exactly one confirmation.
- Amount mismatch and non-NGN currency: not confirmed, with the review note.
- Late payment after the holds were released and the capacity taken: order `CANCELLED`, payment recorded, "refund required" event.
- Payment for a cancelled order and a second payment for a paid order: both recorded with "refund required".
- Webhook for an unknown reference: 200 with no changes. An ignored event type: 200.
- Verify endpoint: success confirms the order, repeated calls are safe, unknown reference returns 404.
- Order and Paystack secrets never appear in captured log output or error responses.

## Do not
- Do not build refunds, admin endpoints, design-request payments, a cart, or frontend code.
- Do not change the Prisma schema. If a field is missing, stop and report.
- Do not add libraries without asking. Use `fetch` and Node's `crypto`.
- Do not commit anything.

## Checklist (all must be true)
- [ ] All tests pass, with the real output and the verbose test list in the report.
- [ ] Manual check (local): create an order, call `/pay`, open `authorizationUrl`, pay with Paystack's **test** card (see Paystack's current test-card docs), then call `/payments/verify/:reference` and confirm the order is `PAID` and the emails arrived.
- [ ] Type-check, lint and build pass.
- [ ] No secret or personal data in logs or in `git diff`.
- [ ] `docs/API.md` and `docs/PROGRESS.md` updated.

## Report back with
- Test output (verbose), type-check, lint and build output.
- The complete `confirmPayment` function and the webhook route handler, including the raw-body mounting line in `app.ts`.
- A trimmed `/pay` response and a trimmed verify response.
- Any deviation from this brief, and why.
