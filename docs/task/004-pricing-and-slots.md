# Task 004: Pricing preview and slot availability

Read `docs/CONTEXT.md`, `docs/API.md` (sections 1, 3 and 4), `docs/PRD.md` (sections 5.2, 5.3, 5.4, 16, 17) and `docs/PROGRESS.md` first.

## Goal
Two read-only, server-authoritative endpoints: one that prices a cart (the server decides every price), and one that reports slot availability with lazy hold expiry. Neither creates orders or bookings. Booking comes in task 005.

## Part A: Pricing preview

`POST /api/v1/pricing/preview`, public, rate limit `RL_READ` (fail open), response `Cache-Control: private, no-store`.

**Request**
```json
{
  "items": [
    { "productId": "...", "sizeId": "...", "quantity": 1,
      "selections": ["optionId", "..."], "messageOnCake": "Happy Birthday Ada" }
  ],
  "fulfilment": "DELIVERY",
  "zoneId": "...",
  "expectedTotal": 4350000
}
```
`fulfilment`, `zoneId` and `expectedTotal` are optional.

**Rules**
1. The product must exist and be active. The size must belong to the product. Every selected option must belong to the product and be active. Reject unknown IDs with `VALIDATION_ERROR`, and put the line number and reason in `details.lines`.
2. Option groups follow `docs/API.md` section 3 ("Option groups and selection rules"). `FLAVOUR`, `FILLING`, `FROSTING` and `VARIANT` take exactly one option. `ADD_ON` takes zero or more. **If a required group has no selection, apply that group's default and return it in `resolvedSelections`.** Two options from the same single-select group is an error.
3. `quantity` is an integer from 1 to 50. `messageOnCake` is allowed only on `CAKE` products, maximum 40 characters, trimmed.
4. Unit price = size price + sum of the selected options' `priceDelta`. Line total = unit price times quantity. Subtotal = sum of line totals. All integers in kobo.
5. Delivery fee: the zone's fee if `fulfilment` is `DELIVERY` and the zone is active (a missing or inactive zone with `DELIVERY` is a validation error), otherwise 0. Total = subtotal + delivery fee.
6. If `expectedTotal` is sent and differs from the computed total, still return 200 with a `PRICE_CHANGED` warning that includes the new total. Never trust the client's number.
7. **Lead time:** for each line, `leadTimeHours` comes from the product. Return `earliestSlotStart` per line and overall (the latest of the lines), as an ISO timestamp, computed as now plus the lead time, then rounded up to the next slot window start (see Part B for windows).

**Response**
```json
{ "data": {
  "lines": [ { "index": 0, "productId": "...", "name": "...", "sizeName": "8 inch",
               "quantity": 1, "unitPrice": 0, "lineTotal": 0,
               "resolvedSelections": [ { "optionId": "...", "group": "FLAVOUR", "name": "...", "priceDelta": 0 } ],
               "productionLine": "CAKES", "leadTimeHours": 48, "earliestSlotStart": "ISO" } ],
  "subtotal": 0, "deliveryFee": 0, "total": 0,
  "earliestSlotStart": "ISO",
  "warnings": [ { "code": "PRICE_CHANGED", "message": "...", "newTotal": 0 } ]
} }
```

## Part B: Slot availability

`GET /api/v1/slots/availability?from=YYYY-MM-DD&to=YYYY-MM-DD&lines=CAKES,HOT_PASTRIES&minLeadHours=48`

Public, `RL_READ` (fail open), `Cache-Control: private, no-store`. `from` and `to` are Lagos dates, `to` is on or after `from`, and the range is at most 31 days. `lines` is a comma list of `CAKES`, `HOT_PASTRIES`, `CHILLED` (default all three). `minLeadHours` is optional, 0 to 336, default 0.

**Time windows** (Africa/Lagos, which has no daylight saving, so a fixed UTC+1 offset is correct; say so in a comment):

| Window | Start | End |
|---|---|---|
| `MORNING` | 10:00 | 13:00 |
| `AFTERNOON` | 13:00 | 16:00 |
| `EVENING` | 16:00 | 19:00 |

**Default capacity** lives in `src/config/capacity.ts`, per production line, per window: `CAKES` 3, `HOT_PASTRIES` 8, `CHILLED` 10. Capacity counts production units: each cart line's quantity counts as that many units, and a pastry pack counts as 1 unit per pack.

**No pre-generated slot rows.** For each date, window and line:
- Capacity and `isBlocked` come from the `Slot` row if one exists, otherwise from the defaults (`isBlocked` false).
- **Lazy hold expiry:** `remaining = capacity - booked + (sum of quantity of SlotBooking rows with status HELD and expiresAt <= now)`. Never below 0, never above capacity. Expired holds free up capacity without any background job. Unexpired holds and confirmed bookings count as taken.
- `isAvailable = !isBlocked && remaining > 0 && windowStart >= now + minLeadHours`.

**Response:** a list of dates, each with its windows, and for each window an object per requested line:
```json
{ "data": [ { "date": "2027-01-05", "windows": [
  { "window": "MORNING", "start": "10:00", "end": "13:00",
    "lines": { "CAKES": { "capacity": 3, "remaining": 2, "isBlocked": false, "isAvailable": true } } } ] } ] }
```

Create a small shared module (`src/services/slots.ts`) for window math, the Lagos timezone helpers, and the `remaining` calculation. Task 005 will reuse it for booking. Do **not** implement booking here.

## Tests required
Pricing:
- Size plus option deltas, quantity, subtotal and total are correct integers.
- A missing required group gets its default, and `resolvedSelections` shows it.
- Two flavours are rejected. Multiple add-ons are accepted.
- Unknown product, wrong-product size, inactive product, and inactive option are all rejected with line details.
- `messageOnCake` rejected on a non-cake product and when over 40 characters.
- Delivery fee applied for DELIVERY with a zone, zero for PICKUP, and a missing zone with DELIVERY rejected.
- `expectedTotal` mismatch returns the `PRICE_CHANGED` warning with the new total.
- Lead time: the earliest slot start is correct for a 24-hour and a 72-hour product, and the overall value is the latest of the lines.

Slots:
- Default capacity is used when no row exists, and a `Slot` row overrides it.
- A blocked slot reports `isBlocked` and `isAvailable: false`.
- A confirmed booking reduces `remaining`. An unexpired `HELD` booking reduces it. An expired `HELD` booking does not.
- `minLeadHours` marks near windows unavailable. Past windows are unavailable.
- A range over 31 days and an invalid line name return `VALIDATION_ERROR`.
- Window start calculation is correct at the Lagos day boundary (for example a time shortly before and after midnight Lagos).
- Both endpoints return `Cache-Control: private, no-store`.

Fixtures: tests create their own rows with a unique prefix and clean up. For time-dependent tests, inject the clock (pass `now` into the service functions) instead of using real time.

## Do not
- Do not create orders, bookings, holds or any `Slot` rows. These endpoints only read.
- Do not build cart, payment or admin endpoints.
- Do not change the Prisma schema. Report anything that looks missing.
- Do not add libraries (no date-time library; use plain `Date` and `Intl` with a fixed offset).
- Do not commit anything.

## Checklist (all must be true)
- [ ] All tests pass with the real output pasted in the report.
- [ ] Manual check: price the red velvet cake with and without an explicit flavour, and confirm the default is applied.
- [ ] Manual check: `GET /slots/availability` for the next 7 days returns defaults for all three lines.
- [ ] Type-check, lint and build pass.
- [ ] `docs/API.md` section 4 updated with the final request and response shapes if they differ from this brief.
- [ ] `docs/PROGRESS.md` updated.

## Report back with
- Test, type-check, lint and build output.
- A pricing preview request and response for a cake with a delivery zone (trimmed).
- A trimmed availability response for 2 days.
- Any deviation from this brief, and why.
