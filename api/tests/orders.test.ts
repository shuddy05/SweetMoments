import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  BookingStatus,
  Fulfilment,
  OptionGroup,
  OrderStatus,
  PaymentStatus,
  ProductionLine,
  ProductType,
  Role,
  TimeWindow,
} from "../src/generated/prisma/client.js";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/lib/prisma.js";
import { signAccessToken } from "../src/lib/tokens.js";
import { releaseIpHold } from "../src/middleware/rate-limit.js";
import {
  cancelOrderForCaller,
  createOrder,
  generateOrderNumber,
  type CreateOrderInput,
} from "../src/services/orders.js";
import {
  addDaysToLagosDate,
  getWindowStartUtc,
  lagosDateToDbDate,
} from "../src/services/slots.js";

const runId = crypto.randomBytes(4).toString("hex");
const token = `ordfix${runId}`;
const app = createApp();

// Isolated future date space in 2037 (unique per run) for injected-clock tests
const dateOffset = Number.parseInt(runId.slice(0, 4), 16) % 250;
const fakeNowDate = addDaysToLagosDate("2037-01-01", dateOffset);
const fakeNow = new Date(
  getWindowStartUtc(fakeNowDate, TimeWindow.MORNING).getTime() - 60 * 60 * 1000,
); // 09:00 WAT on fakeNowDate

// Real-clock future date (+10 days from actual now) for HTTP endpoint tests
const realFutureDate = addDaysToLagosDate(
  new Date().toISOString().slice(0, 10),
  10,
);

const createdOrderIds: string[] = [];
const createdSlotIds: string[] = [];

interface OrderFixtures {
  categoryId: string;
  zoneId: string;
  cakeId: string;
  cakeSizeId: string;
  cakeFlavourId: string;
  pastryId: string;
  pastrySizeId: string;
  pastryVariantId: string;
  userAId: string;
  userAToken: string;
  userBId: string;
  userBToken: string;
}

const fx: OrderFixtures = {
  categoryId: "",
  zoneId: "",
  cakeId: "",
  cakeSizeId: "",
  cakeFlavourId: "",
  pastryId: "",
  pastrySizeId: "",
  pastryVariantId: "",
  userAId: "",
  userAToken: "",
  userBId: "",
  userBToken: "",
};

const CAKE_PRICE = 4_000_000;
const PASTRY_PRICE = 1_000_000;
const ZONE_FEE = 350_000;

function makeOrderInput(
  overrides: Partial<CreateOrderInput> = {},
): CreateOrderInput {
  return {
    items: [
      {
        productId: fx.cakeId,
        sizeId: fx.cakeSizeId,
        quantity: 1,
        selections: [fx.cakeFlavourId],
        messageOnCake: "Happy Birthday Ada",
        notes: "Less icing please",
      },
      {
        productId: fx.pastryId,
        sizeId: fx.pastrySizeId,
        quantity: 2,
        selections: [fx.pastryVariantId],
      },
    ],
    contact: {
      name: "Adaeze Okafor",
      email: `ada-${token}@sweetmoments.test`,
      phone: "08031234567",
    },
    fulfilment: Fulfilment.DELIVERY,
    zoneId: fx.zoneId,
    deliveryAddress: "12 Admiralty Way, Lekki Phase 1",
    slotDate: addDaysToLagosDate(fakeNowDate, 5),
    slotWindow: TimeWindow.AFTERNOON,
    expectedTotal: CAKE_PRICE + 2 * PASTRY_PRICE + ZONE_FEE,
    notes: "Call on arrival",
    ...overrides,
  };
}

function makeSingleCakeInput(
  slotDate: string,
  slotWindow: TimeWindow = TimeWindow.MORNING,
  overrides: Partial<CreateOrderInput> = {},
): CreateOrderInput {
  return {
    items: [
      {
        productId: fx.cakeId,
        sizeId: fx.cakeSizeId,
        quantity: 1,
        selections: [fx.cakeFlavourId],
      },
    ],
    contact: {
      name: "Chinedu Eze",
      email: `chinedu-${token}@sweetmoments.test`,
      phone: "2348031234567",
    },
    fulfilment: Fulfilment.PICKUP,
    slotDate,
    slotWindow,
    expectedTotal: CAKE_PRICE,
    ...overrides,
  };
}

describe("Orders, atomic slot booking, holds, tracking, and cancellation", () => {
  beforeAll(async () => {
    const passwordHash = await hashPassword("FixturePassword!123");

    const [category, zone, userA, userB] = await Promise.all([
      prisma.category.create({
        data: {
          name: `Order Fixture Cat ${runId}`,
          slug: `${token}-cat`,
          sortOrder: 960,
        },
      }),
      prisma.deliveryZone.create({
        data: {
          name: `Order Fixture Zone ${token}`,
          fee: ZONE_FEE,
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          name: "Customer A",
          email: `user-a-${token}@sweetmoments.test`,
          phone: "+2348030000001",
          passwordHash,
          role: Role.CUSTOMER,
          emailVerified: true,
        },
      }),
      prisma.user.create({
        data: {
          name: "Customer B",
          email: `user-b-${token}@sweetmoments.test`,
          phone: "+2348030000002",
          passwordHash,
          role: Role.CUSTOMER,
          emailVerified: true,
        },
      }),
    ]);

    fx.categoryId = category.id;
    fx.zoneId = zone.id;
    fx.userAId = userA.id;
    fx.userBId = userB.id;
    fx.userAToken = await signAccessToken({ id: userA.id, role: userA.role });
    fx.userBToken = await signAccessToken({ id: userB.id, role: userB.role });

    const cake = await prisma.product.create({
      data: {
        name: `Order Fixture Cake ${token}`,
        slug: `${token}-cake`,
        description: `Fixture cake (${token})`,
        categoryId: category.id,
        productType: ProductType.CAKE,
        productionLine: ProductionLine.CAKES,
        images: ["/images/placeholder-product.svg"],
        basePrice: CAKE_PRICE,
        leadTimeHours: 48,
        dietaryTags: [],
        allergens: ["wheat"],
        isActive: true,
        sizes: {
          create: [{ name: "8 inch", price: CAKE_PRICE, servings: 16, sortOrder: 1 }],
        },
        options: {
          create: [
            {
              group: OptionGroup.FLAVOUR,
              name: "Red Velvet",
              priceDelta: 0,
              sortOrder: 1,
              isDefault: true,
              isActive: true,
            },
          ],
        },
      },
      include: { sizes: true, options: true },
    });

    const pastry = await prisma.product.create({
      data: {
        name: `Order Fixture Meat Pies ${token}`,
        slug: `${token}-pies`,
        description: `Fixture pastry (${token})`,
        categoryId: category.id,
        productType: ProductType.PASTRY,
        productionLine: ProductionLine.HOT_PASTRIES,
        images: ["/images/placeholder-product.svg"],
        basePrice: PASTRY_PRICE,
        leadTimeHours: 24,
        dietaryTags: [],
        allergens: ["wheat"],
        isActive: true,
        sizes: {
          create: [{ name: "Box of 6", price: PASTRY_PRICE, servings: 6, sortOrder: 1 }],
        },
        options: {
          create: [
            {
              group: OptionGroup.VARIANT,
              name: "Beef",
              priceDelta: 0,
              sortOrder: 1,
              isDefault: true,
              isActive: true,
            },
          ],
        },
      },
      include: { sizes: true, options: true },
    });

    fx.cakeId = cake.id;
    fx.cakeSizeId = cake.sizes[0]!.id;
    fx.cakeFlavourId = cake.options[0]!.id;
    fx.pastryId = pastry.id;
    fx.pastrySizeId = pastry.sizes[0]!.id;
    fx.pastryVariantId = pastry.options[0]!.id;
  });

  afterAll(async () => {
    await Promise.all(createdOrderIds.map((id) => releaseIpHold(id)));

    if (createdOrderIds.length > 0) {
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }

    // Delete any slots created in our isolated fakeNowDate..+100d range and explicitly tracked slots
    const rangeStart = lagosDateToDbDate(fakeNowDate);
    const rangeEnd = lagosDateToDbDate(addDaysToLagosDate(fakeNowDate, 100));
    const slotsInRange = await prisma.slot.findMany({
      where: {
        OR: [
          { id: { in: createdSlotIds } },
          { date: { gte: rangeStart, lte: rangeEnd } },
        ],
      },
      select: { id: true },
    });
    const allSlotIds = slotsInRange.map((s) => s.id);
    if (allSlotIds.length > 0) {
      await prisma.slotBooking.deleteMany({
        where: { slotId: { in: allSlotIds } },
      });
      await prisma.slot.deleteMany({ where: { id: { in: allSlotIds } } });
    }

    // Clean up realFutureDate slots if no remaining bookings reference them
    const realSlots = await prisma.slot.findMany({
      where: { date: lagosDateToDbDate(realFutureDate) },
      include: { bookings: { select: { id: true } } },
    });
    const emptyRealSlotIds = realSlots
      .filter((s) => s.bookings.length === 0)
      .map((s) => s.id);
    if (emptyRealSlotIds.length > 0) {
      await prisma.slot.deleteMany({ where: { id: { in: emptyRealSlotIds } } });
    }

    const productIds = [fx.cakeId, fx.pastryId].filter(Boolean);
    if (productIds.length > 0) {
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    }
    if (fx.categoryId) {
      await prisma.category.deleteMany({ where: { id: fx.categoryId } });
    }
    if (fx.zoneId) {
      await prisma.deliveryZone.deleteMany({ where: { id: fx.zoneId } });
    }
    const userIds = [fx.userAId, fx.userBId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
  });

  it("creates a guest order with cake + pastry, normalises phone, creates two SlotBookings, increments booked, writes status event, and returns guest accessToken", async () => {
    const ip = `2001:db8:0501:${runId.slice(0, 4)}::1`;
    const res = await request(app)
      .post("/api/v1/orders")
      .set("x-forwarded-for", ip)
      .send(makeOrderInput({ slotDate: realFutureDate, slotWindow: TimeWindow.AFTERNOON }));

    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");

    const order = res.body.data;
    createdOrderIds.push(order.id);

    expect(order.orderNumber).toMatch(/^SM-\d{6}-[A-HJ-NP-Z2-9]{4}$/);
    expect(order.userId).toBeNull();
    expect(order.status).toBe(OrderStatus.PENDING_PAYMENT);
    expect(order.paymentStatus).toBe(PaymentStatus.UNPAID);
    expect(order.contactPhone).toBe("+2348031234567");
    expect(order.subtotal).toBe(CAKE_PRICE + 2 * PASTRY_PRICE);
    expect(order.deliveryFee).toBe(ZONE_FEE);
    expect(order.total).toBe(CAKE_PRICE + 2 * PASTRY_PRICE + ZONE_FEE);
    expect(order.holdExpiresAt).toBeTruthy();
    expect(typeof order.accessToken).toBe("string");
    expect(order.items).toHaveLength(2);
    expect(order.items[0].messageOnCake).toBe("Happy Birthday Ada");
    expect(order.items[0].notes).toBe("Less icing please");
    expect(order.items[0].selections).toEqual([
      { group: "FLAVOUR", name: "Red Velvet", priceDelta: 0 },
    ]);

    const dbOrder = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: {
        slotBookings: { include: { slot: true } },
        statusEvents: true,
      },
    });
    expect(dbOrder.slotBookings).toHaveLength(2);
    const cakeBooking = dbOrder.slotBookings.find(
      (b) => b.slot.line === ProductionLine.CAKES,
    )!;
    const pastryBooking = dbOrder.slotBookings.find(
      (b) => b.slot.line === ProductionLine.HOT_PASTRIES,
    )!;
    expect(cakeBooking.quantity).toBe(1);
    expect(cakeBooking.status).toBe(BookingStatus.HELD);
    expect(cakeBooking.slot.booked).toBeGreaterThanOrEqual(1);
    expect(pastryBooking.quantity).toBe(2);
    expect(pastryBooking.status).toBe(BookingStatus.HELD);
    expect(pastryBooking.slot.booked).toBeGreaterThanOrEqual(2);
    expect(dbOrder.statusEvents).toHaveLength(1);
    expect(dbOrder.statusEvents[0]!.status).toBe(OrderStatus.PENDING_PAYMENT);

    // Cancel immediately to leave realFutureDate clean for other tests
    const cancelRes = await request(app)
      .post(`/api/v1/orders/${order.id}/cancel`)
      .set("authorization", `Bearer ${order.accessToken}`)
      .set("x-forwarded-for", ip);
    expect(cancelRes.status).toBe(200);
  });

  it("creates a logged-in customer order with userId, no guest accessToken, and lists it via GET /api/v1/orders", async () => {
    const ip = `2001:db8:0502:${runId.slice(0, 4)}::1`;
    const res = await request(app)
      .post("/api/v1/orders")
      .set("authorization", `Bearer ${fx.userAToken}`)
      .set("x-forwarded-for", ip)
      .send(makeSingleCakeInput(realFutureDate, TimeWindow.EVENING));

    expect(res.status).toBe(201);
    const order = res.body.data;
    createdOrderIds.push(order.id);

    expect(order.userId).toBe(fx.userAId);
    expect(order.accessToken).toBeUndefined();
    expect(order.deliveryFee).toBe(0);

    const listRes = await request(app)
      .get("/api/v1/orders")
      .set("authorization", `Bearer ${fx.userAToken}`)
      .set("x-forwarded-for", ip);
    expect(listRes.status).toBe(200);
    expect(listRes.headers["cache-control"]).toBe("private, no-store");
    expect(listRes.body.meta.total).toBeGreaterThanOrEqual(1);
    expect(
      (listRes.body.data as Array<{ id: string }>).some((o) => o.id === order.id),
    ).toBe(true);

    // Cancel to release slot
    const cancelRes = await request(app)
      .post(`/api/v1/orders/${order.id}/cancel`)
      .set("authorization", `Bearer ${fx.userAToken}`)
      .set("x-forwarded-for", ip);
    expect(cancelRes.status).toBe(200);
  });

  it("handles 10 concurrent single-unit orders against capacity 3: exactly 3 succeed, 7 fail with SLOT_FULL, booked = 3", async () => {
    const concDate = addDaysToLagosDate(fakeNowDate, 10);
    const slot = await prisma.slot.create({
      data: {
        date: lagosDateToDbDate(concDate),
        window: TimeWindow.MORNING,
        line: ProductionLine.CAKES,
        capacity: 3,
        booked: 0,
        isBlocked: false,
      },
    });
    createdSlotIds.push(slot.id);

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, idx) =>
        createOrder(makeSingleCakeInput(concDate, TimeWindow.MORNING), {
          clientIp: `2001:db8:c00c:${runId.slice(0, 4)}:${idx}::1`,
          now: fakeNow,
        }),
      ),
    );

    const succeeded = results.filter(
      (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof createOrder>>> =>
        r.status === "fulfilled",
    );
    const failed = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );

    for (const s of succeeded) {
      createdOrderIds.push(s.value.id);
    }

    expect(succeeded).toHaveLength(3);
    expect(failed).toHaveLength(7);
    for (const f of failed) {
      expect(f.reason).toMatchObject({ statusCode: 409, code: "SLOT_FULL" });
    }

    const updatedSlot = await prisma.slot.findUniqueOrThrow({
      where: { id: slot.id },
    });
    expect(updatedSlot.booked).toBe(3);
  });

  it("rolls back all lines (all-or-nothing) when the cake line fits but the pastry line is full", async () => {
    const atomicDate = addDaysToLagosDate(fakeNowDate, 12);
    const cakeSlot = await prisma.slot.create({
      data: {
        date: lagosDateToDbDate(atomicDate),
        window: TimeWindow.AFTERNOON,
        line: ProductionLine.CAKES,
        capacity: 3,
        booked: 0,
        isBlocked: false,
      },
    });
    const pastrySlot = await prisma.slot.create({
      data: {
        date: lagosDateToDbDate(atomicDate),
        window: TimeWindow.AFTERNOON,
        line: ProductionLine.HOT_PASTRIES,
        capacity: 1,
        booked: 1,
        isBlocked: false,
      },
    });
    createdSlotIds.push(cakeSlot.id, pastrySlot.id);

    await expect(
      createOrder(
        makeOrderInput({
          slotDate: atomicDate,
          slotWindow: TimeWindow.AFTERNOON,
        }),
        {
          clientIp: `2001:db8:a700:${runId.slice(0, 4)}::1`,
          now: fakeNow,
        },
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: "SLOT_FULL" });

    // Cake line booked count must remain completely unchanged
    const freshCakeSlot = await prisma.slot.findUniqueOrThrow({
      where: { id: cakeSlot.id },
    });
    expect(freshCakeSlot.booked).toBe(0);
  });

  it("reclaims expired holds lazily so a new order takes the freed capacity and marks old bookings RELEASED", async () => {
    const reclaimDate = addDaysToLagosDate(fakeNowDate, 14);
    const slot = await prisma.slot.create({
      data: {
        date: lagosDateToDbDate(reclaimDate),
        window: TimeWindow.MORNING,
        line: ProductionLine.CAKES,
        capacity: 1,
        booked: 0,
        isBlocked: false,
      },
    });
    createdSlotIds.push(slot.id);

    // First order fills the slot at fakeNow
    const firstOrder = await createOrder(
      makeSingleCakeInput(reclaimDate, TimeWindow.MORNING),
      {
        clientIp: `2001:db8:e110:${runId.slice(0, 4)}::1`,
        now: fakeNow,
      },
    );
    createdOrderIds.push(firstOrder.id);

    // Force its hold to expire in the past
    const expiredAt = new Date(fakeNow.getTime() - 60_000);
    await prisma.slotBooking.updateMany({
      where: { orderId: firstOrder.id },
      data: { expiresAt: expiredAt },
    });

    // Second order at fakeNow reclaims the expired hold and books the freed unit
    const secondOrder = await createOrder(
      makeSingleCakeInput(reclaimDate, TimeWindow.MORNING),
      {
        clientIp: `2001:db8:e110:${runId.slice(0, 4)}::2`,
        now: fakeNow,
      },
    );
    createdOrderIds.push(secondOrder.id);

    const oldBookings = await prisma.slotBooking.findMany({
      where: { orderId: firstOrder.id },
    });
    expect(oldBookings).toHaveLength(1);
    expect(oldBookings[0]!.status).toBe(BookingStatus.RELEASED);

    const freshSlot = await prisma.slot.findUniqueOrThrow({
      where: { id: slot.id },
    });
    expect(freshSlot.booked).toBe(1);
  });

  it("rejects SLOT_BLOCKED, LEAD_TIME_NOT_MET, past date, and dates more than 90 days ahead", async () => {
    const ip = `2001:db8:0506:${runId.slice(0, 4)}::1`;

    // 1. SLOT_BLOCKED
    const blockedDate = addDaysToLagosDate(fakeNowDate, 16);
    const blockedSlot = await prisma.slot.create({
      data: {
        date: lagosDateToDbDate(blockedDate),
        window: TimeWindow.MORNING,
        line: ProductionLine.CAKES,
        capacity: 3,
        booked: 0,
        isBlocked: true,
      },
    });
    createdSlotIds.push(blockedSlot.id);

    await expect(
      createOrder(makeSingleCakeInput(blockedDate, TimeWindow.MORNING), {
        clientIp: ip,
        now: fakeNow,
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "SLOT_BLOCKED" });

    // 2. LEAD_TIME_NOT_MET (cake requires 48h; fakeNow is 09:00 WAT -> +1 day MORNING is only 25h away)
    const tooSoonDate = addDaysToLagosDate(fakeNowDate, 1);
    await expect(
      createOrder(makeSingleCakeInput(tooSoonDate, TimeWindow.MORNING), {
        clientIp: ip,
        now: fakeNow,
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "LEAD_TIME_NOT_MET" });

    // 3. Past date
    const pastDate = addDaysToLagosDate(fakeNowDate, -1);
    await expect(
      createOrder(makeSingleCakeInput(pastDate, TimeWindow.MORNING), {
        clientIp: ip,
        now: fakeNow,
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });

    // 4. More than 90 days ahead
    const tooFarDate = addDaysToLagosDate(fakeNowDate, 91);
    await expect(
      createOrder(makeSingleCakeInput(tooFarDate, TimeWindow.MORNING), {
        clientIp: ip,
        now: fakeNow,
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
  });

  it("rejects PRICE_CHANGED without creating an order, bookings, or modifying booked", async () => {
    const priceDate = addDaysToLagosDate(fakeNowDate, 18);
    const slot = await prisma.slot.create({
      data: {
        date: lagosDateToDbDate(priceDate),
        window: TimeWindow.MORNING,
        line: ProductionLine.CAKES,
        capacity: 3,
        booked: 0,
        isBlocked: false,
      },
    });
    createdSlotIds.push(slot.id);

    const beforeOrders = await prisma.order.count({
      where: { slotDate: lagosDateToDbDate(priceDate) },
    });

    await expect(
      createOrder(
        makeSingleCakeInput(priceDate, TimeWindow.MORNING, {
          expectedTotal: CAKE_PRICE - 50_000,
        }),
        {
          clientIp: `2001:db8:0507:${runId.slice(0, 4)}::1`,
          now: fakeNow,
        },
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "PRICE_CHANGED",
      details: expect.objectContaining({ newTotal: CAKE_PRICE }),
    });

    const afterOrders = await prisma.order.count({
      where: { slotDate: lagosDateToDbDate(priceDate) },
    });
    const freshSlot = await prisma.slot.findUniqueOrThrow({
      where: { id: slot.id },
    });
    expect(afterOrders).toBe(beforeOrders);
    expect(freshSlot.booked).toBe(0);
  });

  it("rejects DELIVERY without a deliveryAddress or zoneId and rejects invalid phones", async () => {
    const date = addDaysToLagosDate(fakeNowDate, 20);
    const ip = `2001:db8:0508:${runId.slice(0, 4)}::1`;

    await expect(
      createOrder(
        makeOrderInput({
          slotDate: date,
          deliveryAddress: "",
        }),
        { clientIp: ip, now: fakeNow },
      ),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });

    await expect(
      createOrder(
        makeOrderInput({
          slotDate: date,
          zoneId: null,
        }),
        { clientIp: ip, now: fakeNow },
      ),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });

    await expect(
      createOrder(
        makeSingleCakeInput(date, TimeWindow.MORNING, {
          contact: {
            name: "Bad Phone",
            email: `badphone-${token}@sweetmoments.test`,
            phone: "not-a-phone",
          },
        }),
        { clientIp: ip, now: fakeNow },
      ),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
  });

  it("retries order number generation on unique-constraint collision", async () => {
    const date = addDaysToLagosDate(fakeNowDate, 22);
    const first = await createOrder(
      makeSingleCakeInput(date, TimeWindow.MORNING),
      {
        clientIp: `2001:db8:0509:${runId.slice(0, 4)}::1`,
        now: fakeNow,
      },
    );
    createdOrderIds.push(first.id);

    const attempts: number[] = [];
    const second = await createOrder(
      makeSingleCakeInput(date, TimeWindow.AFTERNOON),
      {
        clientIp: `2001:db8:0509:${runId.slice(0, 4)}::2`,
        now: fakeNow,
        generateNumber: (ts, attempt) => {
          attempts.push(attempt);
          if (attempt === 0) {
            return first.orderNumber; // Forced collision!
          }
          return generateOrderNumber(ts);
        },
      },
    );
    createdOrderIds.push(second.id);

    expect(attempts).toEqual([0, 1]);
    expect(second.orderNumber).not.toBe(first.orderNumber);
    expect(second.orderNumber).toMatch(/^SM-\d{6}-[A-HJ-NP-Z2-9]{4}$/);
  });

  it("enforces the 3-active-holds-per-IP cap (4th returns 429) and frees the slot on cancel", async () => {
    const ip = `2001:db8:ca99:${runId.slice(0, 4)}::1`;
    const capDate = addDaysToLagosDate(fakeNowDate, 24);
    const slot = await prisma.slot.create({
      data: {
        date: lagosDateToDbDate(capDate),
        window: TimeWindow.MORNING,
        line: ProductionLine.CAKES,
        capacity: 10,
        booked: 0,
        isBlocked: false,
      },
    });
    createdSlotIds.push(slot.id);

    const created: Array<Awaited<ReturnType<typeof createOrder>>> = [];
    for (let i = 0; i < 3; i += 1) {
      const ord = await createOrder(
        makeSingleCakeInput(capDate, TimeWindow.MORNING),
        { clientIp: ip, now: fakeNow },
      );
      created.push(ord);
      createdOrderIds.push(ord.id);
    }

    // 4th unpaid order from the same IP within 10 minutes must fail with 429 RATE_LIMITED
    await expect(
      createOrder(makeSingleCakeInput(capDate, TimeWindow.MORNING), {
        clientIp: ip,
        now: fakeNow,
      }),
    ).rejects.toMatchObject({ statusCode: 429, code: "RATE_LIMITED" });

    // Cancel one pending order -> releases capacity AND frees IP-cap entry
    await cancelOrderForCaller(
      created[0]!.id,
      { kind: "order", orderId: created[0]!.id },
      fakeNow,
    );

    const afterCancelSlot = await prisma.slot.findUniqueOrThrow({
      where: { id: slot.id },
    });
    expect(afterCancelSlot.booked).toBe(2);

    // Now a new order from the same IP succeeds!
    const fourth = await createOrder(
      makeSingleCakeInput(capDate, TimeWindow.MORNING),
      { clientIp: ip, now: fakeNow },
    );
    createdOrderIds.push(fourth.id);
    expect(fourth.status).toBe(OrderStatus.PENDING_PAYMENT);
  });

  it("rejects guest order token on requireAuth, returns 404 when reading another user's or another order's ID, and allows own reads", async () => {
    const date = addDaysToLagosDate(fakeNowDate, 26);

    const guestOrderA = await createOrder(
      makeSingleCakeInput(date, TimeWindow.MORNING),
      { clientIp: `2001:db8:0511:${runId.slice(0, 4)}::1`, now: fakeNow },
    );
    const guestOrderB = await createOrder(
      makeSingleCakeInput(date, TimeWindow.AFTERNOON),
      { clientIp: `2001:db8:0511:${runId.slice(0, 4)}::2`, now: fakeNow },
    );
    const userAOrder = await createOrder(
      makeSingleCakeInput(date, TimeWindow.EVENING),
      {
        clientIp: `2001:db8:0511:${runId.slice(0, 4)}::3`,
        userId: fx.userAId,
        now: fakeNow,
      },
    );
    createdOrderIds.push(guestOrderA.id, guestOrderB.id, userAOrder.id);

    // 1. Guest order token must be rejected by requireAuth (/api/v1/me and GET /api/v1/orders)
    const meRes = await request(app)
      .get("/api/v1/me")
      .set("authorization", `Bearer ${guestOrderA.accessToken}`);
    expect(meRes.status).toBe(401);
    expect(meRes.body.error.code).toBe("UNAUTHENTICATED");

    const listWithGuestTokenRes = await request(app)
      .get("/api/v1/orders")
      .set("authorization", `Bearer ${guestOrderA.accessToken}`);
    expect(listWithGuestTokenRes.status).toBe(401);

    // 2. Guest order token can read its own order
    const ownGuestRes = await request(app)
      .get(`/api/v1/orders/${guestOrderA.id}`)
      .set("authorization", `Bearer ${guestOrderA.accessToken}`);
    expect(ownGuestRes.status).toBe(200);
    expect(ownGuestRes.body.data.id).toBe(guestOrderA.id);

    // 3. Guest order token CANNOT read a different order -> 404 (never 403)
    const wrongOrderTokenRes = await request(app)
      .get(`/api/v1/orders/${guestOrderB.id}`)
      .set("authorization", `Bearer ${guestOrderA.accessToken}`);
    expect(wrongOrderTokenRes.status).toBe(404);
    expect(wrongOrderTokenRes.body.error.code).toBe("NOT_FOUND");

    // 4. User B token CANNOT read User A's order -> 404 (never 403)
    const otherUserRes = await request(app)
      .get(`/api/v1/orders/${userAOrder.id}`)
      .set("authorization", `Bearer ${fx.userBToken}`);
    expect(otherUserRes.status).toBe(404);
    expect(otherUserRes.body.error.code).toBe("NOT_FOUND");

    // 5. User A token CAN read User A's order
    const ownUserRes = await request(app)
      .get(`/api/v1/orders/${userAOrder.id}`)
      .set("authorization", `Bearer ${fx.userAToken}`);
    expect(ownUserRes.status).toBe(200);
    expect(ownUserRes.body.data.id).toBe(userAOrder.id);
  });

  it("tracks orders by orderNumber + email and returns identical 404 for wrong email or wrong orderNumber", async () => {
    const date = addDaysToLagosDate(fakeNowDate, 28);
    const email = `track-${token}@sweetmoments.test`;
    const order = await createOrder(
      makeSingleCakeInput(date, TimeWindow.MORNING, {
        contact: {
          name: "Track Customer",
          email,
          phone: "+2348039998888",
        },
      }),
      { clientIp: `2001:db8:0512:${runId.slice(0, 4)}::1`, now: fakeNow },
    );
    createdOrderIds.push(order.id);

    const ip = `2001:db8:72ac:${runId.slice(0, 4)}::1`;
    const okRes = await request(app)
      .get("/api/v1/orders/track")
      .query({ orderNumber: order.orderNumber, email: email.toUpperCase() })
      .set("x-forwarded-for", ip);

    expect(okRes.status).toBe(200);
    expect(okRes.headers["cache-control"]).toBe("private, no-store");
    expect(okRes.body.data).toMatchObject({
      orderNumber: order.orderNumber,
      status: OrderStatus.PENDING_PAYMENT,
      paymentStatus: PaymentStatus.UNPAID,
      slotDate: date,
      slotWindow: TimeWindow.MORNING,
      fulfilment: Fulfilment.PICKUP,
    });
    expect(okRes.body.data.items).toEqual([
      { name: `Order Fixture Cake ${token}`, sizeName: "8 inch", quantity: 1 },
    ]);
    expect(okRes.body.data.timeline).toHaveLength(1);
    // Must not expose customer PII
    expect(okRes.body.data.contactEmail).toBeUndefined();
    expect(okRes.body.data.contactPhone).toBeUndefined();
    expect(okRes.body.data.deliveryAddress).toBeUndefined();

    const wrongEmailRes = await request(app)
      .get("/api/v1/orders/track")
      .query({ orderNumber: order.orderNumber, email: "other@sweetmoments.test" })
      .set("x-forwarded-for", `2001:db8:72ac:${runId.slice(0, 4)}::2`);

    const wrongNumberRes = await request(app)
      .get("/api/v1/orders/track")
      .query({ orderNumber: "SM-999999-ZZZZ", email })
      .set("x-forwarded-for", `2001:db8:72ac:${runId.slice(0, 4)}::3`);

    expect(wrongEmailRes.status).toBe(404);
    expect(wrongNumberRes.status).toBe(404);
    expect(wrongEmailRes.body).toEqual(wrongNumberRes.body);
  });

  it("refuses cancelling a PAID order inside 48 hours and cancels a PAID order outside 48 hours with refund note", async () => {
    const slotDate = addDaysToLagosDate(fakeNowDate, 30);
    const slotWindowStart = getWindowStartUtc(slotDate, TimeWindow.AFTERNOON);

    const paidOrder = await createOrder(
      makeSingleCakeInput(slotDate, TimeWindow.AFTERNOON),
      {
        clientIp: `2001:db8:0513:${runId.slice(0, 4)}::1`,
        userId: fx.userAId,
        now: fakeNow,
      },
    );
    createdOrderIds.push(paidOrder.id);

    // Simulate payment confirmation (PAID + CONFIRMED booking)
    await prisma.$transaction([
      prisma.order.update({
        where: { id: paidOrder.id },
        data: { status: OrderStatus.PAID, paymentStatus: PaymentStatus.PAID },
      }),
      prisma.slotBooking.updateMany({
        where: { orderId: paidOrder.id },
        data: { status: BookingStatus.CONFIRMED },
      }),
    ]);

    const caller = {
      kind: "user" as const,
      user: {
        id: fx.userAId,
        name: "Customer A",
        email: `user-a-${token}@sweetmoments.test`,
        phone: "+2348030000001",
        role: Role.CUSTOMER,
        emailVerified: true,
        createdAt: fakeNow,
      },
    };

    // Inside 48 hours (47 hours before slot start) -> refused with 409
    const inside48h = new Date(slotWindowStart.getTime() - 47 * 60 * 60 * 1000);
    await expect(
      cancelOrderForCaller(paidOrder.id, caller, inside48h),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "CONFLICT",
      message: expect.stringMatching(/contact the bakery/i),
    });

    // Outside 48 hours (49 hours before slot start) -> cancelled with "refund required" note
    const outside48h = new Date(slotWindowStart.getTime() - 49 * 60 * 60 * 1000);
    const cancelled = await cancelOrderForCaller(paidOrder.id, caller, outside48h);

    expect(cancelled.status).toBe(OrderStatus.CANCELLED);
    expect(cancelled.timeline?.at(-1)).toMatchObject({
      status: OrderStatus.CANCELLED,
      note: "refund required",
    });

    const bookings = await prisma.slotBooking.findMany({
      where: { orderId: paidOrder.id },
      include: { slot: true },
    });
    expect(bookings[0]!.status).toBe(BookingStatus.RELEASED);
    expect(bookings[0]!.slot.booked).toBe(0);

    // Cancelling an already CANCELLED order -> 409
    await expect(
      cancelOrderForCaller(paidOrder.id, caller, outside48h),
    ).rejects.toMatchObject({ statusCode: 409, code: "CONFLICT" });
  });
});
