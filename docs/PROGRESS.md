# Progress

Updated by the coding agent at the end of every task. Paste this file into a new Claude chat to bring it up to speed.

## Current status
Phase: 0, setup (complete)
Last completed task: 001 scaffold (`docs/task/001-scaffold.md`)
Next task: 002 (next task brief in `docs/task/`)

## Done
- **001 scaffold:**
  - Initialized git repository, root `.gitignore` (ignores `.env`, `.env.*`, `node_modules/`, `.next/`, `api/dist/`, `api/src/generated/`), and root `README.md`.
  - Created `/web` Next.js 16.5.3 app (App Router, TypeScript, Tailwind CSS 4, ESLint, `@tanstack/react-query`) with placeholder home page and `web/.env.example`.
  - Created `/api` Express 5 + TypeScript strict-mode project (`express`, `cors`, `helmet`, `dotenv`, `zod`, `pino`, `bcryptjs`, `prisma@7.10.1`, `@prisma/client@7.10.1`, `@prisma/adapter-pg@7.10.1`, `pg`) with fail-fast Zod env config (`src/config/env.ts`), shared Prisma client (`src/lib/prisma.ts`), global error handler (`src/middleware/error-handler.ts`), `GET /api/v1/health` (`src/routes/health.ts`), and `api/.env.example`.
  - Saved full v1 schema in `api/prisma/schema.prisma`, configured `api/prisma.config.ts`, and applied migrations `20261229131822_init` and `20261229132000_add_slot_booked_check` (`CHECK ("booked" >= 0 AND "booked" <= "capacity")`) to Neon.
  - Created idempotent `api/prisma/seed.ts` for the 6 Lagos delivery zones and the initial `OWNER` user, and verified running `npx prisma db seed` twice without errors or duplicates.
  - Verified `GET /api/v1/health` returns `{"data":{"status":"ok","db":true}}`, `web` dev/build/typecheck/lint pass, `api` build/typecheck/lint pass, missing env vars exit with a clear error, and `api/.env` is git-ignored.

## Decisions made while building
- **Prisma version (`7.10.1`):** Pinned `prisma`, `@prisma/client`, and `@prisma/adapter-pg` to `^7.10.1`. Prisma `8.0.1` replaces `@prisma/client` with `@prisma/orm-postgres` and a contract-based workflow, whereas this project uses `schema.prisma` and `@prisma/client`.
- **Prisma 7 schema/config adaptations:**
  - Moved connection URL out of `api/prisma/schema.prisma` into `api/prisma.config.ts` (`url: env("DIRECT_URL")` for CLI migrations, plus `migrations.seed: "tsx prisma/seed.ts"`).
  - Updated `generator client` to `provider = "prisma-client"` with `output = "../src/generated/prisma"`, and instantiated `PrismaClient` with `@prisma/adapter-pg` + `pg.Pool` using pooled `DATABASE_URL`.
  - Reformatted single-line PRD enum declarations into multiline PSL syntax; no models, fields, enum values, or relations were changed.
- **Password hashing:** Installed `bcryptjs` (pure JS) for owner seeding to avoid native C++ build-tool issues on Windows and Vercel serverless.
- **Seed delivery zone fees (kobo):** Lekki `350000`, Victoria Island `350000`, Yaba `300000`, Ikeja `400000`, Mainland `450000`, Other `0` (quote-based).
- **Placeholder home page branding:** Displayed `"SweetMoments"` and the `"Demo project, not a real business"` notice per `CONTEXT.md` and `PRD.md` (the brief mentioned the older `"Velvet Crumb Cakes"` name).
- **Web fonts (temporary):** Removed default `next/font/google` fetch from `web/src/app/layout.tsx` so `next build` works offline during scaffolding; typography will be added in the storefront UI phase.

## Open issues and questions
- Which sender address or domain will Brevo emails come from (needs SPF and DKIM)?
- Is a 10-minute slot hold long enough for bank transfers?
- Confirm placeholder delivery zone fees seeded in `api/prisma/seed.ts` before checkout is built.

## Environment notes
- Neon project created: yes (`DATABASE_URL` pooled and `DIRECT_URL` direct configured in `api/.env`; migrations applied and seeded)
- Paystack test keys added to api/.env: no
- Deployed anywhere: no
