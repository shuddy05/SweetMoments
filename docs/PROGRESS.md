# Progress

Updated by the coding agent at the end of every task. Paste this file into a new Claude chat to bring it up to speed.

## Current status
Phase: 1, foundation (orders, atomic slot booking, holds, tracking, cancellation, and cleanup complete)
Last completed task: 005 orders and atomic slot booking (`docs/task/005-orders-and-booking.md`)
Next task: 006 Paystack payments and webhooks (next task brief in `docs/task/`)

## Done
- **001 scaffold:**
  - Initialized git repository, root `.gitignore` (ignores `.env`, `.env.*`, `node_modules/`, `.next/`, `api/dist/`, `api/src/generated/`), and root `README.md`.
  - Created `/web` Next.js 16.5.3 app (App Router, TypeScript, Tailwind CSS 4, ESLint, `@tanstack/react-query`) with placeholder home page and `web/.env.example`.
  - Created `/api` Express 5 + TypeScript strict-mode project (`express`, `cors`, `helmet`, `dotenv`, `zod`, `pino`, `bcryptjs`, `prisma@7.10.1`, `@prisma/client@7.10.1`, `@prisma/adapter-pg@7.10.1`, `pg`) with fail-fast Zod env config (`src/config/env.ts`), shared Prisma client (`src/lib/prisma.ts`), global error handler (`src/middleware/error-handler.ts`), `GET /api/v1/health` (`src/routes/health.ts`), and `api/.env.example`.
  - Saved full v1 schema in `api/prisma/schema.prisma`, configured `api/prisma.config.ts`, and applied migrations `20261229131822_init` and `20261229132000_add_slot_booked_check` (`CHECK ("booked" >= 0 AND "booked" <= "capacity")`) to Neon.
  - Created idempotent `api/prisma/seed.ts` for the 6 Lagos delivery zones and the initial `OWNER` user (`emailVerified: true`), and verified running `npx prisma db seed` twice without errors or duplicates.
  - Verified `GET /api/v1/health` returns `{"data":{"status":"ok","db":true}}`, `web` dev/build/typecheck/lint pass, `api` build/typecheck/lint pass, missing env vars exit with a clear error, and `api/.env` is git-ignored.
- **002 auth, OTP email, and rate limiting:**
  - Added `vitest`, `supertest`, `@types/supertest`, `jose`, `@upstash/ratelimit`, and `@upstash/redis` to `/api` with `npm test` (`vitest run`).
  - Extended `api/src/config/env.ts` and `api/.env.example` for `OTP_HMAC_SECRET`, Upstash Redis (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`), and Brevo (`BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`). All are required in `NODE_ENV=production`; Upstash and Brevo may be omitted in `development`.
  - Implemented bcryptjs (cost 12, min length 10) password helpers (`src/lib/password.ts`) and JWT access tokens (HS256 via `jose`, 15m, `sub` + `role`) + opaque 48-byte SHA-256-hashed rotating refresh tokens (30d, reuse revokes all user sessions) (`src/lib/tokens.ts`).
  - Implemented Brevo v3 transactional email client (`src/services/email.ts`) with OTP and "account already exists" templates and a development-only console fallback.
  - Implemented HMAC-SHA256 OTP service (`src/services/otp.ts`) using `crypto.randomInt`, 10-minute expiry, 5-attempt invalidation, 60-second resend cooldown, constant-time comparison, and invalidation of prior unused codes.
  - Implemented IPv6 `/64`-aware client IP normalization (`src/lib/ip.ts`) and Upstash Redis sliding-window rate limiting (`src/middleware/rate-limit.ts`) with global 300/min, `RL_AUTH`, `RL_OTP_SEND`, `RL_OTP_VERIFY`, `RL_READ`, `429` + `Retry-After` + `RATE_LIMITED`, fail-closed `503` on auth/OTP routes, and fail-open on public reads.
  - Implemented `requireAuth` and `requireRole` guards (`src/middleware/auth.ts`) and all `docs/API.md` section 2 routes in `src/routes/auth.ts` and `src/routes/me.ts` (including `/me` profile and `/me/addresses` CRUD), all sending `Cache-Control: private, no-store`.
  - Verified all 16 Vitest tests (6 unit + 10 integration against Neon & Upstash), live end-to-end Brevo OTP registration/verification/login/logout (email delivered to Primary inbox), seeded owner login, live 6-attempt login `429` rate limiting, `typecheck`, `lint`, and `build`.
- **003 public catalogue API and seed data:**
  - Implemented the four public catalogue endpoints in `api/src/routes/catalogue.ts` and `api/src/services/catalogue.ts`: `GET /api/v1/categories`, `GET /api/v1/products`, `GET /api/v1/products/:slug`, `GET /api/v1/delivery-zones`.
  - Added strict Zod validation for `GET /products` query parameters (unknown parameters return `VALIDATION_ERROR`), repeatable `dietary` AND filtering, case-insensitive `flavour` option filtering, `minPrice`/`maxPrice` on `basePrice` (kobo), case-insensitive `q` search across `name` and `description`, sorting (`popular` by `OrderItem` count with alphabetical fallback, `newest`, `price_asc`, `price_desc`), and pagination (`pageSize` default 12, capped at 48).
  - Implemented parameterised `$queryRaw` (`Prisma.sql`) facet queries for `categories`, `dietary` (using `CROSS JOIN LATERAL unnest(p."dietaryTags")`), and `types`, each excluding its own filter dimension while keeping all other active filters.
  - Added CDN caching helper (`api/src/lib/http-cache.ts`) sending `Cache-Control: public, s-maxage=60, stale-while-revalidate=300` and SHA-256 `ETag` with `If-None-Match` -> `304` support, protected by fail-open `RL_READ`.
  - Extended `api/prisma/seed.ts` (idempotent upserts by slug, fictional Lagos data, single placeholder image constant `/images/placeholder-product.svg`) with 8 categories and 24 products across cakes, cupcakes, cheesecakes, savoury pastries, small chops, yoghurt & parfaits, and snack boxes.
- **003b option defaults, seed coherence, and FK indexes:**
  - Added `sortOrder Int @default(0)` and `isDefault Boolean @default(false)` to `ProductOption`, plus FK indexes `CartItem(productId)`, `OrderItem(productId)`, and `SlotBooking(slotId)` via migration `20261230164000_product_option_defaults_and_fk_indexes` (applied with `prisma migrate deploy`, confirmed up to date).
  - Updated `GET /api/v1/products/:slug` in `api/src/services/catalogue.ts` to return `isDefault` and `sortOrder` on every option, ordered by `sortOrder`, then `name`.
  - Audited and updated all 24 seeded products in `api/prisma/seed.ts` so every required group (`FLAVOUR`, `FILLING`, `FROSTING`, `VARIANT`) has exactly one default at `priceDelta: 0` and `sortOrder: 1`, `ADD_ON` has no default, named-flavour/variant products default to their own flavour/variant at `priceDelta: 0`, and stale legacy option rows are deactivated cleanly on re-seed. Verified `npx prisma db seed` runs twice cleanly with zero duplicates.
  - Added seed audit test across all active DB products, option `isDefault`/`sortOrder` ordering fixture test (`tests/catalogue.test.ts`), and explicit `rlRead` route attachment + fail-open tests (`tests/unit.test.ts`). All 26 tests across 3 files, `typecheck`, `lint`, and `build` pass.
- **004 pricing preview and slot availability:**
  - Added default per-window capacity configuration (`CAKES: 3`, `HOT_PASTRIES: 8`, `CHILLED: 10`) in `api/src/config/capacity.ts`.
  - Implemented shared Africa/Lagos (fixed UTC+1, no DST) timezone math, window start/lead-time rounding, lazy hold expiry `remaining` calculation, and `getSlotAvailability` in `api/src/services/slots.ts` (read-only; never creates `Slot` rows).
  - Implemented server-authoritative `previewPricing` in `api/src/services/pricing.ts` enforcing active products/sizes/options, single-select required groups with automatic default resolution (`resolvedSelections`), multi-select `ADD_ON`s, integer kobo totals, `messageOnCake` (CAKE-only, trimmed, max 40 chars), `DELIVERY`/`PICKUP` zone validation, `PRICE_CHANGED` warning on `expectedTotal` mismatch, and per-line + overall `earliestSlotStart`.
  - Wired `POST /api/v1/pricing/preview` (`api/src/routes/pricing.ts`) and `GET /api/v1/slots/availability` (`api/src/routes/slots.ts`) into `api/src/app.ts` with fail-open `RL_READ` and `Cache-Control: private, no-store`.
  - Updated `docs/API.md` section 4 with the final request/response shapes.
  - Added integration and unit tests in `api/tests/pricing.test.ts`, `api/tests/slots.test.ts`, and `api/tests/unit.test.ts` (all 40 tests across 5 files, `typecheck`, `lint`, and `build` pass; manual verification run against live seeded Red Velvet cake and 7-day slot availability).
- **005 orders, atomic slot booking, holds, tracking, cancellation, and cleanup:**
  - Added `ORDER_TOKEN_SECRET` and `CRON_SECRET` to `api/src/config/env.ts` (required in `production`, distinct dev/test fallbacks locally, verified `ORDER_TOKEN_SECRET !== JWT_ACCESS_SECRET`) and `api/.env.example`.
  - Added Nigerian/E.164 phone normaliser (`api/src/lib/phone.ts`), order-scoped 24h guest JWT helpers (`signOrderAccessToken`/`verifyOrderAccessToken` in `api/src/lib/tokens.ts`, rejected by `requireAuth`), and `optionalAuth`/`resolveOrderCaller` in `api/src/middleware/auth.ts`.
  - Added fail-closed `RL_HOLD` (10/min per IP), query-email support for `RL_AUTH` on `GET /orders/track`, and Upstash Redis sorted-set active-hold cap (`holds:ip:<ip>`, max 3 active unpaid holds per IP, reverse-mapped via `holds:order:<orderId>` for cancel/cleanup removal, fail-closed `503`) in `api/src/middleware/rate-limit.ts`.
  - Implemented `POST /api/v1/orders`, `GET /api/v1/orders`, `GET /api/v1/orders/track`, `GET /api/v1/orders/:id`, and `POST /api/v1/orders/:id/cancel` in `api/src/services/orders.ts` and `api/src/routes/orders.ts` with single-transaction (15s timeout) re-pricing, fixed-order line booking (`CAKES` -> `HOT_PASTRIES` -> `CHILLED`), parameterised atomic hold reclaim + capacity increment SQL, order-number collision retries (`SM-YYMMDD-XXXX`), `OrderItem` snapshotting, 404 ownership isolation, and 48-hour paid cancellation rules.
  - Implemented constant-time `x-cron-secret`-authenticated `POST /api/v1/internal/cron/cleanup` (`api/src/services/cleanup.ts`, `api/src/routes/internal.ts`, mounted before `globalRateLimit`) and added daily cron entry in `api/vercel.json`.
  - Updated `docs/API.md` sections 6 and 9, and added 15 new integration tests (`tests/orders.test.ts`, `tests/cleanup.test.ts`) plus 3 unit tests (`tests/unit.test.ts`) covering concurrency (10 parallel orders vs capacity 3), all-or-nothing rollback, lazy hold reclaim, IP cap, tracking, cancellation, and idempotent cleanup.

## Decisions made while building
- **Prisma version (`7.10.1`):** Pinned `prisma`, `@prisma/client`, and `@prisma/adapter-pg` to `^7.10.1`. Prisma `8.0.1` replaces `@prisma/client` with `@prisma/orm-postgres` and a contract-based workflow, whereas this project uses `schema.prisma` and `@prisma/client`.
- **Prisma 7 schema/config adaptations:**
  - Moved connection URL out of `api/prisma/schema.prisma` into `api/prisma.config.ts` (`url: env("DIRECT_URL")` for CLI migrations, plus `migrations.seed: "tsx prisma/seed.ts"`).
  - Updated `generator client` to `provider = "prisma-client"` with `output = "../src/generated/prisma"`, and instantiated `PrismaClient` with `@prisma/adapter-pg` + `pg.Pool` using pooled `DATABASE_URL`.
  - Reformatted single-line PRD enum declarations into multiline PSL syntax; no models, fields, enum values, or relations were changed.
- **Password hashing:** Installed `bcryptjs` (pure JS, cost 12) to avoid native C++ build-tool issues on Windows and Vercel serverless.
- **JWT library:** Chose `jose` (ESM-native, zero external deps, built-in TypeScript types) over `jsonwebtoken`.
- **Non-enumerating 60-second OTP resend cooldown:** Enforced via Redis `SET NX EX 60` keyed on `(purpose, email)` (in addition to `OtpCode.createdAt` in Postgres) so both registered and unregistered emails return the exact same `429` cooldown behavior without leaking account existence.
- **Error code alignment:** Updated unhandled 500 error code in `api/src/middleware/error-handler.ts` from `INTERNAL_SERVER_ERROR` to `INTERNAL_ERROR` to match `docs/API.md` section 1.
- **Automated email test isolation:** Added a test-only `setEmailSenderForTests` hook in `src/services/email.ts` (strictly restricted to `NODE_ENV=test`) so Vitest integration tests capture OTP codes in memory without sending bounced emails through Brevo to fake `@sweetmoments.test` addresses.
- **Seed idempotency for sizes & options:** Since `ProductSize` and `ProductOption` have no composite unique constraints in `schema.prisma`, `seed.ts` reconciles child rows by `(productId, name)` and `(productId, group, name)` and deactivates stale removed options (`isActive: false, isDefault: false`) so repeated runs update in place without duplicating rows or changing existing IDs.
- **Placeholder image URL:** Used local constant `PLACEHOLDER_IMAGE_URL = "/images/placeholder-product.svg"` across seeded categories and products (no external hotlinking); will be replaced during the Cloudinary media task.
- **Seed delivery zone fees (kobo):** Lekki `350000`, Victoria Island `350000`, Yaba `300000`, Ikeja `400000`, Mainland `450000`, Other `0` (quote-based).
- **Placeholder home page branding:** Displayed `"SweetMoments"` and the `"Demo project, not a real business"` notice per `CONTEXT.md` and `PRD.md` (the 001 brief mentioned the older `"Velvet Crumb Cakes"` name).
- **Web fonts (temporary):** Removed default `next/font/google` fetch from `web/src/app/layout.tsx` so `next build` works offline during scaffolding; typography will be added in the storefront UI phase.

## Open issues and questions
- **Task 006 critical note (payment after hold expiry):** A Paystack payment can arrive after an order's 10-minute slot holds have expired (and been reclaimed lazily or by cleanup). Payment confirmation in Task 006 MUST check that the order's `SlotBooking` rows are still `HELD` before marking them `CONFIRMED`; if any were already `RELEASED`, it must try to re-book the slot atomically or flag the order/payment for refund instead of silently confirming an overbooked slot.
- **Local `.env` reminder:** Add generated `ORDER_TOKEN_SECRET` and `CRON_SECRET` values to `api/.env` (currently using dev-only fallbacks locally; both are required in `NODE_ENV=production`).
- **PRD section 16 sync needed:** `api/prisma/schema.prisma` now includes `ProductOption.sortOrder`, `ProductOption.isDefault`, and FK indexes `CartItem(productId)`, `OrderItem(productId)`, and `SlotBooking(slotId)` from Task 003b; `docs/PRD Velvet Crumb Cakes (Portfolio Project).md` section 16 should be synced to match.
- Which custom sender domain (with SPF and DKIM) will Brevo use before public launch? (Verified personal sender works for local dev and delivered to Primary inbox.)
- Is a 10-minute slot hold long enough for bank transfers?
- Confirm placeholder delivery zone fees seeded in `api/prisma/seed.ts` before checkout is built.

## Environment notes
- Neon project created: yes (`DATABASE_URL` pooled and `DIRECT_URL` direct configured in `api/.env`; 3 migrations applied and seeded with 8 categories & 24 products)
- Upstash Redis configured in `api/.env`: yes (live sliding-window rate limiting verified)
- Brevo configured in `api/.env`: yes (Authorized IPs blocking disabled; live OTP delivery verified to Primary inbox)
- Paystack test keys added to `api/.env`: no
- Deployed anywhere: no
