# SweetMoments: Project Context

Read this file and `docs/PRD.md` at the start of every session. Read `docs/PROGRESS.md` to see what is done and what is next. If a task conflicts with these files, stop and ask instead of guessing.

## What this is
A fictional Lagos cake and pastry business, built as a production-quality portfolio project. Customers browse cakes, savoury pastries (meat pie, egg roll, sausage roll), small chops and yoghurt, customise an order, pick a delivery or pickup slot, and pay online (Paystack **test mode only**). The owner manages products, orders, capacity and custom-design quotes in an admin dashboard. The site must show a visible "Demo project, not a real business" notice.

## Stack (decided, do not change without asking)
- **Frontend:** Next.js (App Router, TypeScript), Tailwind CSS, React Query, React Hook Form + Zod. Server-render product pages for SEO.
- **Backend:** Node.js + Express + TypeScript, REST API, JWT access tokens + refresh tokens.
- **Database:** Neon (PostgreSQL) through **Prisma**. Pooled URL for the app, direct URL for migrations.
- **Payments:** Paystack, test mode, webhook-verified.
- **Images:** Cloudinary. Product images are public, customer reference images are private with signed URLs. **Uploads go directly from the browser to storage using signed uploads.** The API only issues the signature and stores the file key. Never stream file uploads through the API (Vercel rejects request bodies over about 4.5 MB).
- **Email and OTP:** Brevo transactional email API (`BREVO_API_KEY` in env). OTP codes are 6 digits from `crypto.randomInt`, stored hashed in `OtpCode`, valid 10 minutes, max 5 attempts, 60-second resend cooldown, and responses never reveal whether an email is registered (PRD section 17.4).
- **Hosting (later):** Vercel for both. `web` and `api` are two separate Vercel projects from this repo, each with its own root directory and environment variables. Deployment is a late task; build and test locally first.

## Repo layout
```
/web            Next.js app
/api            Express API + Prisma (api/prisma/schema.prisma)
/docs           PRD.md, CONTEXT.md, PROGRESS.md, tasks/
```
Only the API talks to the database. The web app never imports Prisma and never sees database credentials.

## Conventions
- TypeScript strict mode everywhere. No `any` unless commented why.
- **Money is an integer in kobo.** Never use floats for money. Format to naira only in the UI.
- Validate every request body, query and param with Zod. Return errors as `{ "error": { "code": "STRING_CODE", "message": "Human readable", "details": {} } }`.
- Success responses: `{ "data": ... }`. Lists add `{ "meta": { "page", "pageSize", "total" } }`.
- REST naming: plural nouns, kebab-case paths, `/api/v1` prefix.
- Dates stored in UTC, shown in Africa/Lagos.
- Secrets only in `.env` files. Commit `.env.example` with placeholder values. Never commit `.env`, never print secrets in logs.
- Commit messages: `type(scope): summary` (for example `feat(api): add health endpoint`).
- Small files, small functions, no dead code, no TODO left without a note in PROGRESS.md.

## Business rules that code must respect
1. Guest carts live in the browser (localStorage) and hold only product IDs, selections and quantities. **The server re-prices every line at checkout**; never trust a client price.
2. Slot booking must be atomic: one SQL update that only succeeds if `booked + qty <= capacity` and the slot is not blocked. Add a DB check constraint as a safety net.
3. A slot hold lasts 10 minutes. Holds expire **lazily**: every availability and booking query ignores holds past `expiresAt`, so correctness never depends on a background job. A daily cron job only cleans up stale rows and cancels unpaid orders.

### Serverless rules (the API runs on Vercel)
- No in-process timers, in-memory caches, sessions kept in memory, or WebSockets. State lives in the database.
- One shared Prisma client, using the pooled Neon URL. Run `prisma generate` during the build.
- The Paystack webhook route must use the raw body parser (for signature verification) before the JSON parser.
- Keep `src/app.ts` exporting the Express app without calling `listen`, so a Vercel entry file can wrap it later.
4. Capacity is tracked per production line (cakes, hot pastries, chilled), per date and time window.
5. Orders are confirmed only after the Paystack webhook is verified (signature check) and recorded in `PaymentWebhookEvent` with a unique event ID, so repeated webhooks never double-confirm.
6. Order items snapshot name, size, price and selections at purchase time.
7. Products have a minimum lead time; earlier dates are not selectable.
8. Custom-design quotes expire (default 72 hours), use an unguessable token link, and convert to a normal order on deposit payment.
9. WhatsApp in v1 is plain `wa.me` links only (click-to-chat and prefilled status messages from the admin). No WhatsApp API.

## API behaviour rules (details in PRD section 17)
- **The API is the source of truth** for filtering, sorting, searching and pagination. The frontend never filters or sorts a product list itself and never decides prices or availability.
- Filter state lives in the URL query string. Next.js Server Components fetch from the API on the server, React Query hydrates on the client, and filter changes refetch from the API.
- Catalogue GET endpoints send `Cache-Control: public, s-maxage=60, stale-while-revalidate=300` and ETags. Cart, orders, quotes, account, admin, auth and payments send `private, no-store`. Never cache anything that varies by user.
- Admin product edits trigger on-demand revalidation of the web cache through a protected route.
- Rate limiting uses Upstash Redis (`@upstash/ratelimit`), never an in-memory limiter. Return HTTP 429 with `Retry-After` and error code `RATE_LIMITED`. Cap active slot holds per IP.
- IP rate limiting has three layers: a global per-IP limit (300 per minute) across the API, per-route-group limits, and IP + email combined keys on auth and OTP routes. Read the client IP from `x-forwarded-for` with `trust proxy` set.

## Scope guardrails
- v1 scope is the PRD MVP plus custom-design quotes and WhatsApp links.
- **Out of scope for now:** reviews, coupons, loyalty, blog, gift cards, subscriptions, WhatsApp Business API.
- Do not add libraries, services or features that are not in the PRD or the current task brief without asking first.

## Working agreement for the coding agent
- Work on one task brief at a time, from `docs/tasks/`. Do exactly what the brief says, nothing more.
- Show a short plan before large changes.
- Do not change the Prisma schema without being asked. If a task needs a schema change, stop and say so.
- Run lint, type-check and tests before saying a task is done. Report real output, not assumptions.
- Never run `git commit`, `git push`, `git amend` or change git remotes unless the human asks. The human controls git history.
- End every task by updating `docs/PROGRESS.md` (done, next, open issues, anything surprising).
- If something in the brief is ambiguous or seems wrong, ask instead of improvising.

## Definition of done (every task)
- It meets every item in the brief's checklist.
- Type-check and lint pass. New logic has tests where the brief asks for them.
- No secrets in the diff. `.env.example` is updated if new variables were added.
- `docs/PROGRESS.md` is updated.
