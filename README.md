# SweetMoments

> **Demo project, not a real business.** SweetMoments is a fictional Lagos cake and pastry storefront and admin platform built as a portfolio project. All payments run in Paystack test mode only.

## Repository Layout

- `/web` — Next.js (App Router, TypeScript, Tailwind CSS, React Query) storefront & admin UI
- `/api` — Express + TypeScript REST API + Prisma ORM (Neon PostgreSQL)
- `/docs` — Project context, PRD, progress log, and task briefs

## Prerequisites

- Node.js 20+ and npm
- A [Neon](https://neon.tech) PostgreSQL database (pooled `DATABASE_URL` and direct `DIRECT_URL`)

## Setup

### 1. API (`/api`)

```bash
cd api
cp .env.example .env
# Fill in DATABASE_URL, DIRECT_URL, WEB_ORIGIN, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, OWNER_EMAIL, OWNER_PASSWORD
npm install
npx prisma migrate deploy
npx prisma db seed
npm run dev
```

Health check: `GET http://localhost:4000/api/v1/health`

### 2. Web (`/web`)

```bash
cd web
cp .env.example .env.local
# Set NEXT_PUBLIC_API_URL=http://localhost:4000
npm install
npm run dev
```

Open `http://localhost:3000`.

## Scripts

Run inside `/api` or `/web`:

- `npm run dev` — start development server
- `npm run build` — production build
- `npm run lint` — run ESLint
- `npm run typecheck` — run TypeScript type check (`tsc --noEmit`)
