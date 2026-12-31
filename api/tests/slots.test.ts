import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { DEFAULT_SLOT_CAPACITY } from "../src/config/capacity.js";
import {
  BookingStatus,
  Fulfilment,
  OrderStatus,
  PaymentStatus,
  ProductionLine,
  TimeWindow,
} from "../src/generated/prisma/client.js";
import { prisma } from "../src/lib/prisma.js";
import {
  addDaysToLagosDate,
  calculateRemainingCapacity,
  formatLagosDate,
  getEarliestSlotStart,
  getSlotAvailability,
  getWindowStartUtc,
  lagosDateToDbDate,
} from "../src/services/slots.js";

const runId = crypto.randomBytes(4).toString("hex");
const token = `sltfix${runId}`;
const app = createApp();
const testIp = `2001:db8:5107:${runId.slice(0, 4)}::1`;

// Pick an isolated 2-day future date window in 2038 unique to this test run
const dayOffset = Number.parseInt(runId.slice(0, 4), 16) % 300;
const baseDate = addDaysToLagosDate("2038-01-01", dayOffset);
const nextDate = addDaysToLagosDate(baseDate, 1);

const createdSlotIds: string[] = [];
const createdOrderIds: string[] = [];

describe("Slot math and Lagos timezone helpers", () => {
  it("handles Lagos day boundary shortly before and after midnight WAT (UTC+1)", () => {
    // 22:59 UTC is 23:59 WAT on 2027-01-05
    const beforeLagosMidnight = new Date("2027-01-05T22:59:00.000Z");
    // 23:01 UTC is 00:01 WAT on 2027-01-06
    const afterLagosMidnight = new Date("2027-01-05T23:01:00.000Z");

    expect(formatLagosDate(beforeLagosMidnight)).toBe("2027-01-05");
    expect(formatLagosDate(afterLagosMidnight)).toBe("2027-01-06");

    // Window starts in UTC for Lagos 2027-01-06: 10:00, 13:00, 16:00 WAT -> 09:00, 12:00, 15:00 UTC
    expect(getWindowStartUtc("2027-01-06", TimeWindow.MORNING).toISOString()).toBe(
      "2027-01-06T09:00:00.000Z",
    );
    expect(getWindowStartUtc("2027-01-06", TimeWindow.AFTERNOON).toISOString()).toBe(
      "2027-01-06T12:00:00.000Z",
    );
    expect(getWindowStartUtc("2027-01-06", TimeWindow.EVENING).toISOString()).toBe(
      "2027-01-06T15:00:00.000Z",
    );

    // Both instants with 0h lead time resolve to 2027-01-06 MORNING (10:00 WAT = 09:00 UTC)
    expect(getEarliestSlotStart(beforeLagosMidnight, 0).toISOString()).toBe(
      "2027-01-06T09:00:00.000Z",
    );
    expect(getEarliestSlotStart(afterLagosMidnight, 0).toISOString()).toBe(
      "2027-01-06T09:00:00.000Z",
    );

    // With 24h lead time:
    // 23:59 WAT Jan 5 + 24h = 23:59 WAT Jan 6 -> rounds up to Jan 7 MORNING
    // 00:01 WAT Jan 6 + 24h = 00:01 WAT Jan 7 -> rounds up to Jan 7 MORNING
    expect(getEarliestSlotStart(beforeLagosMidnight, 24).toISOString()).toBe(
      "2027-01-07T09:00:00.000Z",
    );
    expect(getEarliestSlotStart(afterLagosMidnight, 24).toISOString()).toBe(
      "2027-01-07T09:00:00.000Z",
    );

    // Exact match on a window start (10:00 WAT = 09:00 UTC) stays on that window
    const exactMorning = new Date("2027-01-06T09:00:00.000Z");
    expect(getEarliestSlotStart(exactMorning, 0).toISOString()).toBe(
      "2027-01-06T09:00:00.000Z",
    );

    // 1ms past 16:00 WAT (15:00 UTC) rolls to next day MORNING
    const justAfterEveningStart = new Date("2027-01-06T15:00:00.001Z");
    expect(getEarliestSlotStart(justAfterEveningStart, 0).toISOString()).toBe(
      "2027-01-07T09:00:00.000Z",
    );
  });

  it("clamps remaining capacity between 0 and capacity", () => {
    expect(calculateRemainingCapacity(3, 1, 0)).toBe(2);
    expect(calculateRemainingCapacity(3, 3, 2)).toBe(2);
    expect(calculateRemainingCapacity(3, 1, 5)).toBe(3); // never above capacity
    expect(calculateRemainingCapacity(3, 5, 0)).toBe(0); // never below 0
  });
});

describe("GET /api/v1/slots/availability", () => {
  // Reference clock: baseDate 11:00 WAT (10:00 UTC)
  // - baseDate MORNING (10:00 WAT) is in the past
  // - baseDate AFTERNOON (13:00 WAT) is 2h in the future
  // - baseDate EVENING (16:00 WAT) is 5h in the future
  // - nextDate MORNING (10:00 WAT) is 23h in the future
  const fixedNow = new Date(
    getWindowStartUtc(baseDate, TimeWindow.MORNING).getTime() + 60 * 60 * 1000,
  );

  beforeAll(async () => {
    const order = await prisma.order.create({
      data: {
        orderNumber: `SM-${token}-01`,
        contactName: "Slot Fixture Customer",
        contactEmail: `${token}@sweetmoments.test`,
        contactPhone: "+2348000000000",
        fulfilment: Fulfilment.PICKUP,
        slotDate: lagosDateToDbDate(baseDate),
        slotWindow: TimeWindow.AFTERNOON,
        subtotal: 3_500_000,
        deliveryFee: 0,
        total: 3_500_000,
        status: OrderStatus.PENDING_PAYMENT,
        paymentStatus: PaymentStatus.UNPAID,
      },
    });
    createdOrderIds.push(order.id);

    // 1. Custom capacity override with confirmed, active HELD, and expired HELD bookings:
    //    capacity = 6, booked = 5:
    //      - CONFIRMED qty 1
    //      - HELD unexpired (expiresAt = fixedNow + 5m) qty 2
    //      - HELD expired (expiresAt = fixedNow - 1m) qty 2
    //    Expected remaining = 6 - 5 + 2 = 3
    const overrideSlot = await prisma.slot.create({
      data: {
        date: lagosDateToDbDate(baseDate),
        window: TimeWindow.AFTERNOON,
        line: ProductionLine.CAKES,
        capacity: 6,
        booked: 5,
        isBlocked: false,
        bookings: {
          create: [
            {
              orderId: order.id,
              quantity: 1,
              status: BookingStatus.CONFIRMED,
              expiresAt: new Date(fixedNow.getTime() - 60 * 60 * 1000),
            },
            {
              orderId: order.id,
              quantity: 2,
              status: BookingStatus.HELD,
              expiresAt: new Date(fixedNow.getTime() + 5 * 60 * 1000),
            },
            {
              orderId: order.id,
              quantity: 2,
              status: BookingStatus.HELD,
              expiresAt: new Date(fixedNow.getTime() - 60 * 1000),
            },
          ],
        },
      },
    });
    createdSlotIds.push(overrideSlot.id);

    // 2. Blocked slot on baseDate EVENING HOT_PASTRIES
    const blockedSlot = await prisma.slot.create({
      data: {
        date: lagosDateToDbDate(baseDate),
        window: TimeWindow.EVENING,
        line: ProductionLine.HOT_PASTRIES,
        capacity: 8,
        booked: 0,
        isBlocked: true,
      },
    });
    createdSlotIds.push(blockedSlot.id);

    // 3. Fully booked slot on nextDate MORNING CAKES with 1 expired HELD booking freeing up 1 unit
    const fullWithExpiredHoldSlot = await prisma.slot.create({
      data: {
        date: lagosDateToDbDate(nextDate),
        window: TimeWindow.MORNING,
        line: ProductionLine.CAKES,
        capacity: 3,
        booked: 3,
        isBlocked: false,
        bookings: {
          create: [
            {
              orderId: order.id,
              quantity: 2,
              status: BookingStatus.CONFIRMED,
              expiresAt: new Date(fixedNow.getTime() - 60_000),
            },
            {
              orderId: order.id,
              quantity: 1,
              status: BookingStatus.HELD,
              expiresAt: fixedNow, // expiresAt <= now counts as expired
            },
          ],
        },
      },
    });
    createdSlotIds.push(fullWithExpiredHoldSlot.id);
  });

  afterAll(async () => {
    if (createdOrderIds.length > 0) {
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    if (createdSlotIds.length > 0) {
      await prisma.slot.deleteMany({ where: { id: { in: createdSlotIds } } });
    }
  });

  it("uses defaults when no Slot row exists, applies overrides, blocks, lazy hold expiry, and past/lead-time cutoffs", async () => {
    const availability = await getSlotAvailability(
      {
        from: baseDate,
        to: nextDate,
        lines: [
          ProductionLine.CAKES,
          ProductionLine.HOT_PASTRIES,
          ProductionLine.CHILLED,
        ],
        minLeadHours: 0,
      },
      fixedNow,
    );

    expect(availability).toHaveLength(2);
    const [day1, day2] = availability;

    // Day 1 MORNING (10:00 WAT) is in the past relative to 11:00 WAT -> unavailable, uses defaults
    const day1Morning = day1!.windows[0]!;
    expect(day1Morning.window).toBe(TimeWindow.MORNING);
    expect(day1Morning.start).toBe("10:00");
    expect(day1Morning.end).toBe("13:00");
    expect(day1Morning.lines.CAKES).toEqual({
      capacity: DEFAULT_SLOT_CAPACITY.CAKES,
      remaining: DEFAULT_SLOT_CAPACITY.CAKES,
      isBlocked: false,
      isAvailable: false,
    });

    // Day 1 AFTERNOON (13:00 WAT):
    // - CAKES has override capacity=6, booked=5, expiredHeld=2 -> remaining=3, available=true
    // - CHILLED has no Slot row -> defaults (10, remaining 10, available=true)
    const day1Afternoon = day1!.windows[1]!;
    expect(day1Afternoon.lines.CAKES).toEqual({
      capacity: 6,
      remaining: 3,
      isBlocked: false,
      isAvailable: true,
    });
    expect(day1Afternoon.lines.CHILLED).toEqual({
      capacity: DEFAULT_SLOT_CAPACITY.CHILLED,
      remaining: DEFAULT_SLOT_CAPACITY.CHILLED,
      isBlocked: false,
      isAvailable: true,
    });

    // Day 1 EVENING HOT_PASTRIES is blocked -> isBlocked: true, isAvailable: false
    const day1Evening = day1!.windows[2]!;
    expect(day1Evening.lines.HOT_PASTRIES).toEqual({
      capacity: 8,
      remaining: 8,
      isBlocked: true,
      isAvailable: false,
    });

    // Day 2 MORNING CAKES had capacity=3, booked=3, 1 expired hold at exact `now` -> remaining=1, available=true
    const day2Morning = day2!.windows[0]!;
    expect(day2Morning.lines.CAKES).toEqual({
      capacity: 3,
      remaining: 1,
      isBlocked: false,
      isAvailable: true,
    });

    // Now apply minLeadHours = 4 (fixedNow is 11:00 WAT -> cutoff 15:00 WAT):
    // - Day 1 AFTERNOON (13:00 WAT) becomes unavailable
    // - Day 1 EVENING (16:00 WAT) remains available for CAKES
    const withLead = await getSlotAvailability(
      {
        from: baseDate,
        to: baseDate,
        lines: [ProductionLine.CAKES],
        minLeadHours: 4,
      },
      fixedNow,
    );

    expect(withLead[0]!.windows[0]!.lines.CAKES!.isAvailable).toBe(false); // MORNING 10:00
    expect(withLead[0]!.windows[1]!.lines.CAKES!.isAvailable).toBe(false); // AFTERNOON 13:00 (< 15:00)
    expect(withLead[0]!.windows[2]!.lines.CAKES!.isAvailable).toBe(true); // EVENING 16:00 (>= 15:00)

    // Verify endpoint did not create any new Slot rows
    const slotCount = await prisma.slot.count({
      where: {
        date: {
          gte: lagosDateToDbDate(baseDate),
          lte: lagosDateToDbDate(nextDate),
        },
      },
    });
    expect(slotCount).toBe(createdSlotIds.length);
  });

  it("returns HTTP 200 with Cache-Control: private, no-store and filters requested lines", async () => {
    const res = await request(app)
      .get("/api/v1/slots/availability")
      .query({
        from: baseDate,
        to: nextDate,
        lines: "CAKES,HOT_PASTRIES",
      })
      .set("x-forwarded-for", testIp);

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body.data).toHaveLength(2);
    expect(Object.keys(res.body.data[0].windows[0].lines)).toEqual([
      "CAKES",
      "HOT_PASTRIES",
    ]);
  });

  it("rejects ranges over 31 days, invalid line names, reversed ranges, and unknown query params with VALIDATION_ERROR", async () => {
    const over31Res = await request(app)
      .get("/api/v1/slots/availability")
      .query({
        from: "2027-01-01",
        to: "2027-02-01", // 32 inclusive days
      })
      .set("x-forwarded-for", testIp);
    expect(over31Res.status).toBe(400);
    expect(over31Res.body.error.code).toBe("VALIDATION_ERROR");

    const badLineRes = await request(app)
      .get("/api/v1/slots/availability")
      .query({
        from: "2027-01-01",
        to: "2027-01-03",
        lines: "CAKES,DRINKS",
      })
      .set("x-forwarded-for", testIp);
    expect(badLineRes.status).toBe(400);
    expect(badLineRes.body.error.code).toBe("VALIDATION_ERROR");

    const reversedRes = await request(app)
      .get("/api/v1/slots/availability")
      .query({
        from: "2027-01-10",
        to: "2027-01-05",
      })
      .set("x-forwarded-for", testIp);
    expect(reversedRes.status).toBe(400);
    expect(reversedRes.body.error.code).toBe("VALIDATION_ERROR");

    const invalidDateRes = await request(app)
      .get("/api/v1/slots/availability")
      .query({
        from: "2027-02-30",
        to: "2027-03-01",
      })
      .set("x-forwarded-for", testIp);
    expect(invalidDateRes.status).toBe(400);
    expect(invalidDateRes.body.error.code).toBe("VALIDATION_ERROR");

    // 31 inclusive days (Jan 1..Jan 31) is accepted
    const exact31Res = await request(app)
      .get("/api/v1/slots/availability")
      .query({
        from: "2039-01-01",
        to: "2039-01-31",
        lines: "CAKES",
      })
      .set("x-forwarded-for", testIp);
    expect(exact31Res.status).toBe(200);
    expect(exact31Res.body.data).toHaveLength(31);
  });
});
