# Task 001: Scaffold the repo and connect the database

Read `docs/CONTEXT.md`, `docs/PRD.md` and `docs/PROGRESS.md` first.

## Goal
A working monorepo where the Next.js app and the Express API both run locally, and the API can reach the Neon database through Prisma with the full v1 schema migrated.

## Before you start (the human does this)
1. Create a Neon project and copy **two** connection strings: the pooled one and the direct one.
2. Put them in `api/.env` as `DATABASE_URL` (pooled) and `DIRECT_URL` (direct). Do not paste them anywhere else.

## Do this
1. **Repo root:** initialise git (if not already), add a root `.gitignore` (node_modules, `.env`, build output, `.next`), a short `README.md` (what the project is, how to run `web` and `api`), and keep the `docs/` folder as it is.
2. **`/web`:** create a Next.js app with TypeScript, App Router, Tailwind CSS and ESLint. Add React Query. The home page can be a simple placeholder with the text "Velvet Crumb Cakes". Add `NEXT_PUBLIC_API_URL` to `web/.env.example`.
3. **`/api`:** create an Express + TypeScript project with these dependencies and no others unless needed to run: `express`, `cors`, `helmet`, `dotenv`, `zod`, `pino` (logging), `prisma`, `@prisma/client`. Use a fast TypeScript dev runner (`tsx`) and a `build` script.
   - Structure: `src/index.ts` (starts the server), `src/app.ts` (builds the Express app), `src/config/env.ts` (validates environment variables with Zod and fails fast if any are missing), `src/lib/prisma.ts` (single Prisma client), `src/routes/health.ts`.
   - Configure CORS to allow only the origin in `WEB_ORIGIN`.
   - Add a global error handler that returns the error format from `CONTEXT.md`.
4. **Prisma:** take the Prisma schema from section 16 of `docs/PRD.md` and save it as `api/prisma/schema.prisma`, unchanged except for anything required by the installed Prisma version. **Check the current Prisma documentation for the installed major version**: newer versions may require the connection URLs in `prisma.config.ts` instead of `schema.prisma`. If you have to adapt, tell me exactly what you changed.
5. **Migration:** run the first migration (name it `init`) against the Neon database. Then add a migration that adds the check constraint on `Slot`: `CHECK (booked >= 0 AND booked <= capacity)`. Use a custom SQL migration for it.
6. **Health endpoint:** `GET /api/v1/health` returns `{ "data": { "status": "ok", "db": true } }`, where `db` comes from running `SELECT 1` through Prisma. If the database is unreachable it returns a 503 in the standard error format.
7. **Seed stub:** create `api/prisma/seed.ts` that inserts the delivery zones (Lekki, Ikeja, Yaba, Victoria Island, Mainland, Other) and one owner user (email and password read from environment variables, password hashed with bcrypt). Add the `prisma db seed` configuration. Do not seed products yet.
8. **Scripts:** root-level or per-folder scripts so these work: `npm run dev` in `web`, `npm run dev` in `api`, `npm run build`, `npm run lint`, `npm run typecheck` in both.
9. **Env files:** `api/.env.example` and `web/.env.example` with placeholder values for every variable used (`DATABASE_URL`, `DIRECT_URL`, `PORT`, `WEB_ORIGIN`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `OWNER_EMAIL`, `OWNER_PASSWORD`, `NEXT_PUBLIC_API_URL`).

## Do not
- Do not build any product, cart, order or auth endpoints yet.
- Do not change the schema design. If something in it looks wrong, report it instead of fixing it.
- Do not add libraries beyond those listed without asking.
- Do not commit `.env` files.

## Checklist (all must be true)
- [ ] `cd api && npm run dev` starts the server, and `curl http://localhost:<PORT>/api/v1/health` returns `status: ok` and `db: true`.
- [ ] `cd web && npm run dev` shows the placeholder home page.
- [ ] `npx prisma migrate status` shows all migrations applied, including the Slot check constraint.
- [ ] `npx prisma db seed` creates the zones and the owner user, and can be run twice without errors or duplicates.
- [ ] Type-check and lint pass in both `web` and `api`.
- [ ] Missing a required env variable makes the API exit with a clear message.
- [ ] No secrets in `git status` or `git diff`.
- [ ] `docs/PROGRESS.md` updated, including the Prisma version installed and any adaptations made.

## Report back with
- Output of the health check, `prisma migrate status`, and the type-check/lint commands.
- Any deviation from this brief, and why.
- The Prisma version installed.
