# Task 002: Authentication, OTP email and rate limiting

Read `docs/CONTEXT.md`, `docs/API.md` (sections 1 and 2), `docs/PRD.md` (sections 5.7, 17.3, 17.4) and `docs/PROGRESS.md` first.

## Goal
Customers can register, verify their email with an OTP, log in, refresh tokens, log out, and reset their password. Auth and OTP routes are protected by IP-based rate limiting. A role guard exists for later admin routes.

## Before you start (the human does this)
1. Create a free **Upstash Redis** database and copy its REST URL and REST token.
2. Create a free **Brevo** account, create an API key, and verify one sender email address.
3. Add these to `api/.env` (never paste them into chat): `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`, `OTP_HMAC_SECRET` (a long random value).

## Do this
1. **Tests first:** add `vitest` and `supertest`. Add an `npm test` script. Tests run against the real Neon database using unique test emails, and clean up their own rows.
2. **Env:** extend `src/config/env.ts` for the new variables. In `NODE_ENV=production` all are required. In development, Brevo and Upstash may be missing (see steps 4 and 5).
3. **Passwords and tokens (`src/lib/`):**
   - Password hashing with bcryptjs, cost 12, minimum password length 10.
   - Access token: JWT signed with `JWT_ACCESS_SECRET`, 15 minutes, claims `sub` and `role`.
   - Refresh token: 48 random bytes, returned once, stored only as a SHA-256 hash in `RefreshToken`, 30 days, rotated on every refresh. If a revoked token is presented, revoke all refresh tokens for that user and return 401.
4. **Email (`src/services/email.ts`):** a small Brevo transactional email client using `fetch` against Brevo's API (check the current Brevo API docs for the endpoint and headers). Templates for the OTP code and an "account already exists" notice, plain and simple HTML. If `BREVO_API_KEY` is missing and `NODE_ENV` is `development`, print the email to the console instead of sending. This fallback must never run in production.
5. **Rate limiting (`src/middleware/rate-limit.ts`):**
   - Use `@upstash/ratelimit` with `@upstash/redis`, sliding window. If the Upstash variables are missing and `NODE_ENV` is `development`, fall back to an in-memory limiter. Never in production.
   - Set Express `trust proxy` correctly. Read the client IP from `x-forwarded-for`, and treat an IPv6 address as one client per /64.
   - Provide: a global limiter (300/min per IP), and named limiters `RL_AUTH`, `RL_OTP_SEND`, `RL_OTP_VERIFY` with the limits in `docs/API.md` section 1. Auth and OTP limiters key on IP and email together where an email is in the body.
   - On limit: HTTP 429, `Retry-After` header, error code `RATE_LIMITED`.
   - If Redis is unreachable, auth and OTP routes fail closed (return 503), and public read routes fail open.
6. **OTP service (`src/services/otp.ts`):** 6 digits from `crypto.randomInt`, stored as an HMAC of the code (using `OTP_HMAC_SECRET`) in `OtpCode`, 10-minute expiry, maximum 5 wrong attempts then the code is invalidated, new code invalidates earlier unused codes for the same email and purpose, 60-second resend cooldown, constant-time comparison.
7. **Routes (`src/routes/auth.ts`, `src/routes/me.ts`):** implement exactly the endpoints in `docs/API.md` section 2, including `/me` and addresses. Validate everything with Zod. Responses for register, resend and forgot-password are always the same generic 202 whether or not the email exists. If an email already belongs to a verified account, register sends the "account already exists" notice instead of an OTP.
8. **Guards (`src/middleware/auth.ts`):** `requireAuth` (valid access token, loads the user) and `requireRole(...roles)`. Return the standard error format.
9. **Seed:** make sure the seeded owner user has `emailVerified: true` so the owner can log in.
10. **Env example and docs:** update `api/.env.example` with every new variable (placeholders only) and update `docs/PROGRESS.md`.

## Tests required
- Register, verify OTP, login, refresh, logout happy path.
- Wrong OTP five times invalidates the code. Expired OTP is rejected. Resend within 60 seconds is rejected.
- Refresh rotation works, and reusing an old refresh token revokes the user's tokens.
- Register with an existing email returns the same response and does not create a duplicate.
- Login before verification returns `EMAIL_NOT_VERIFIED`.
- Rate limiting returns 429 with `Retry-After` after the limit is exceeded.
- `requireRole` rejects a customer on an owner route.

## Do not
- Do not build catalogue, cart, order or admin endpoints.
- Do not set cookies. Tokens are returned in the JSON body.
- Do not log passwords, OTP codes, tokens or secrets, except the development-only console email fallback.
- Do not change the Prisma schema. If it seems wrong, report it.
- Do not add libraries beyond: `vitest`, `supertest`, `jsonwebtoken` (or `jose`), `@upstash/ratelimit`, `@upstash/redis`, and their types, unless you ask first.

## Checklist (all must be true)
- [ ] All tests pass, with real output pasted in the report.
- [ ] Manual check: register a real test account, receive the OTP email through Brevo, verify, log in.
- [ ] Hitting login more than 5 times in a minute with the same email returns 429 with `Retry-After`.
- [ ] No endpoint reveals whether an email is registered.
- [ ] Type-check and lint pass.
- [ ] No secrets in `git diff` or logs.
- [ ] `docs/PROGRESS.md` updated.

## Report back with
- Test output, type-check and lint output.
- The curl or PowerShell commands you used for the manual check, with tokens removed.
- Any deviation from this brief, and why.
