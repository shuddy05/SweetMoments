# Task 003b: Option defaults, seed realism fix and foreign key indexes

Read `docs/CONTEXT.md`, `docs/API.md` (section 3, including the new "Option groups and selection rules"), `docs/tasks/003-catalogue.md` and `docs/PROGRESS.md` first.

## Why this task exists
Review of task 003 found two gaps that would break pricing and checkout later:
1. `ProductOption` has no default flag and no ordering. The UI cannot know which flavour or filling is preselected, and the pricing code has no rule for required groups.
2. The seed data is not coherent: "Classic Red Velvet Celebration Cake" defaults to other flavours and charges extra for Red Velvet.

## Do this
1. **Schema migration (the only schema change allowed in this task).** Add to `ProductOption`:
   - `sortOrder Int @default(0)`
   - `isDefault Boolean @default(false)`
   Add these indexes (Prisma does not create foreign-key indexes in Postgres automatically):
   - `OrderItem`: `@@index([productId])`
   - `SlotBooking`: `@@index([slotId])`
   - `CartItem`: `@@index([productId])`
   Name the migration `product_option_defaults_and_fk_indexes`. Do not add other indexes (no GIN or composite indexes yet).
2. **API:** product detail returns `isDefault` and `sortOrder` on every option, and options within each group are ordered by `sortOrder`, then name. The list endpoint does not change.
3. **Seed audit and fix (`prisma/seed.ts`):** review all 24 products and make them coherent:
   - Every product with options in a required group (`FLAVOUR`, `FILLING`, `FROSTING`, `VARIANT`) has **exactly one** option with `isDefault: true` in that group, and that default has `priceDelta: 0`.
   - `ADD_ON` options have no default.
   - Products named after a flavour (red velvet, lemon, chocolate, and so on) offer that flavour as the default at no extra cost, and never charge extra for their own named flavour. They may still offer other flavours as paid or free alternatives.
   - No negative `priceDelta` anywhere.
   - Set `sortOrder` so the default comes first in each group, then the rest in a sensible order (not alphabetical).
   - The seed must stay idempotent and must update existing rows in place (the existing reconcile logic by productId, group and name is fine).
4. **Docs:** update `docs/PROGRESS.md`. If the Prisma schema in `docs/PRD.md` section 16 differs from the real schema now, say so in the report (the human will re-sync the PRD).

## Tests required
- A test that loads every active product from the database after the seed and asserts, for each required group present: exactly one default, default `priceDelta` is 0, and all `priceDelta` values are 0 or greater.
- Product detail returns options with `isDefault` and `sortOrder`, ordered correctly, using a fixture product.
- Existing catalogue and auth tests still pass.

## Also confirm (answer in the report, fix if missing)
- Is the `RL_READ` limiter applied to all four catalogue routes, and does it fail open when Redis is unreachable? If this is not tested, add one test for the fail-open behaviour.

## Do not
- Do not change any other model, field or relation.
- Do not build pricing, cart, slot or order endpoints.
- Do not add libraries.
- Do not commit anything.

## Checklist (all must be true)
- [ ] The migration applies cleanly with `prisma migrate deploy` and `prisma migrate status` shows it applied.
- [ ] `npx prisma db seed` runs twice with no errors and no duplicates.
- [ ] The red velvet cake detail shows Red Velvet as the default flavour at `priceDelta: 0`.
- [ ] The seed audit test passes.
- [ ] Type-check, lint, build and all tests pass.
- [ ] `docs/PROGRESS.md` updated.

## Report back with
- Test, type-check, lint and build output.
- The product detail response for the red velvet cake (trimmed to flavour options).
- The migration SQL.
- Any product you changed in the seed beyond the red velvet cake, and why.
- The answer to the `RL_READ` question.
