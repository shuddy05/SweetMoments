# Task 003: Public catalogue API and seed data

Read `docs/CONTEXT.md`, `docs/API.md` (sections 1 and 3), `docs/PRD.md` (sections 5.1, 5.2, 17.1, 17.2) and `docs/PROGRESS.md` first.

## Goal
The public catalogue endpoints work, with server-side filtering, sorting, pagination, facet counts and CDN-friendly caching, backed by realistic seed data for a Lagos cake and pastry business.

## Do this
1. **Endpoints (`src/routes/catalogue.ts`):** implement exactly the four public endpoints in `docs/API.md` section 3: `GET /categories`, `GET /products`, `GET /products/:slug`, `GET /delivery-zones`.
2. **Query validation:** validate `GET /products` query with Zod in strict mode. Unknown parameters return `VALIDATION_ERROR`. `dietary` is repeatable (`?dietary=eggless&dietary=vegan`). `pageSize` defaults to 12 and is capped at 48. Prices are in kobo.
3. **Filter semantics:**
   - `category` matches the category slug. `type` matches `productType`.
   - `dietary` requires **all** listed tags (AND).
   - `flavour` matches a `ProductOption` in group `FLAVOUR`, case-insensitive.
   - `minPrice` and `maxPrice` apply to `basePrice`.
   - `q` is a case-insensitive match on name and description.
   - Inactive products (`isActive = false`) never appear in any list, and their detail returns 404.
4. **Sorting:** `newest` (by `createdAt`), `price_asc`, `price_desc`, and `popular`. For `popular`, order by the number of order items per product (a Prisma relation count), with name as the tie-breaker, so with no orders it falls back to alphabetical.
5. **Facets:** the list response includes `facets` with `categories`, `dietary` and `types` counts. Each facet dimension is computed with all the **other** filters applied but not its own dimension, so the filter panel shows what is still reachable. Use `$queryRaw` with `Prisma.sql` where Prisma's API is awkward (for example unnesting `dietaryTags`). Keep the SQL readable, parameterised and commented.
6. **Response shapes:**
   - List item: `id`, `name`, `slug`, `categorySlug`, `productType`, `image` (first image), `basePrice` (the "from" price), `dietaryTags`, `leadTimeHours`.
   - Detail: all of the above plus `description`, `images`, `allergens`, `productionLine`, `sizes` (ordered by `sortOrder`), and `options` grouped by `group`, active options only.
7. **Caching:** all four endpoints send `Cache-Control: public, s-maxage=60, stale-while-revalidate=300` and an `ETag`. A request with a matching `If-None-Match` returns 304 with no body.
8. **Rate limiting:** apply `RL_READ` (120/min per IP) to these routes with the existing limiter. If Redis is unreachable, these routes **fail open**.
9. **Seed data (`prisma/seed.ts`):** extend the seed, keeping it idempotent (upsert by slug, safe to run repeatedly, no duplicates).
   - 8 categories: Birthday Cakes, Wedding Cakes, Cupcakes, Cheesecakes, Savoury Pastries, Small Chops, Yoghurt and Parfaits, Snack Boxes.
   - About 24 products across them: cakes, meat pie, chicken pie, egg roll, sausage roll, samosa and spring roll small chops, yoghurt parfait cups and bottles, mixed snack boxes.
   - Each product has a believable description (2 to 3 sentences, original wording), sizes, options, `dietaryTags`, `allergens`, `leadTimeHours`, the correct `productType` and `productionLine`.
   - Cakes: sizes 6, 8, 10 inch (and one tiered option), flavours such as vanilla, chocolate, red velvet, lemon, coconut, marble, fillings, add-ons (candles, topper, card).
   - Pastries: pack sizes of 6, 12 and 24, with variants such as beef, chicken, vegetarian.
   - Yoghurt: 250 ml and 500 ml, with flavours.
   - Lead times: cakes 48 hours, tiered 72 hours, pastries and chilled items 24 hours.
   - Prices in kobo and realistic for Lagos in 2026: cakes roughly 25,000 to 120,000 naira, pastries about 1,500 naira per piece, yoghurt about 1,800 to 3,500 naira.
   - `images`: use a single placeholder URL constant (to be replaced when the Cloudinary task runs). Do not hotlink other sites.
   - Mark the seed file with a comment that all data is fictional.
10. **Tests (`tests/catalogue.test.ts`):** create their own fixture rows with a unique slug prefix and delete them afterwards, so tests do not depend on the seed.

## Tests required
- Category and type filters, the dietary AND behaviour, flavour filter, price range, search `q`.
- Each sort order, including `popular` falling back cleanly with no orders.
- Pagination: `page`, `pageSize` default, and cap at 48.
- An unknown query parameter returns `VALIDATION_ERROR`.
- Facet counts exclude the facet's own dimension and match the filtered results.
- Inactive product is missing from lists and returns 404 on detail.
- `Cache-Control` and `ETag` are present, and `If-None-Match` returns 304.
- Detail response groups options correctly and orders sizes.

## Do not
- Do not build admin product endpoints, image uploads, cart, pricing, slots or orders.
- Do not change the Prisma schema. If an index or field seems to be missing, report it.
- Do not add libraries without asking.
- Do not commit anything (see the git rule in `docs/CONTEXT.md`).

## Checklist (all must be true)
- [ ] `npm test` passes, with the real output in the report.
- [ ] `npx prisma db seed` runs twice with no errors and no duplicates, and `GET /api/v1/products` returns about 24 products.
- [ ] Manual check: a combined filter such as `?type=PASTRY&dietary=...&sort=price_asc` returns correct results and facet counts.
- [ ] `GET /api/v1/products` twice with `If-None-Match` returns 304 the second time.
- [ ] Type-check, lint and build pass.
- [ ] `docs/PROGRESS.md` updated.

## Report back with
- Test output, type-check, lint and build output.
- Example responses for `GET /products?type=PASTRY&sort=price_asc&pageSize=3` (trimmed) and `GET /products/<one slug>`.
- The SQL used for the facets.
- Any deviation from this brief, and why.
