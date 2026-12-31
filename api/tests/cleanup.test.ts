import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import {
  BookingStatus,
  Fulfilment,
  OrderStatus,
  OtpPurpose,
  PaymentStatus,
  ProductionLine,
  Role,
  TimeWindow,
} from "../src/generated/prisma/client.js";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/lib/prisma.js";
import { recordIpHold, releaseIpHold } from "../src/middleware/rate-limit.js";
import { runCleanup } from "../src/services/cleanup.js";
import { addDaysToLagosDate, lagosDateToDbDate } from "../src/services/slots.js";

const runId = crypto.randomBytes(4).toString("hex");
const token = `clnfix${runId}`;
const app = createApp();

// Isolated future date in 2036
const dateOffset = Number.parseInt(runId.slice(0, 4), 16) % 250;
const slotDateStr = addDaysToLagosDate("2036-01-01", dateOffset);

const createdOrderIds: string[] = [];
const createdSlotIds: string[] = [];
const createdOtpIds: string[] = [];
const createdRefreshIds: string[] = [];
let fixtureUserId = "";

describe("POST /api/v1/internal/cron/cleanup", () => {
  beforeAll(async () => {
    const passwordHash = await hashPassword("CleanupFixture!123");
    const user = await prisma.user.create({
      data: {
        name: "Cleanup User",
        email: `cleanup-${token}@sweetmoments.test`,
        passwordHash,
        role: Role.CUSTOMER,
        emailVerified: true,
      },
    });
    fixtureUserId = user.id;
  });

  afterAll(async () => {
    await Promise.all(createdOrderIds.map((id) => releaseIpHold(id)));
    if (createdOrderIds.length > 0) {
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    if (createdSlotIds.length > 0) {
      await prisma.slotBooking.deleteMany({
        where: { slotId: { in: createdSlotIds } },
      });
      await prisma.slot.deleteMany({ where: { id: { in: createdSlotIds } } });
    }
    if (createdOtpIds.length > 0) {
      await prisma.otpCode.deleteMany({ where: { id: { in: createdOtpIds } } });
    }
    if (createdRefreshIds.length > 0) {
      await prisma.refreshToken.deleteMany({
        where: { id: { in: createdRefreshIds } },
      });
    }
    if (fixtureUserId) {
      await prisma.user.deleteMany({ where: { id: fixtureUserId } });
    }
  });

  it("returns 401 when x-cron-secret is missing or wrong and 200 when valid", async () => {
    const missingRes = await request(app).post("/api/v1/internal/cron/cleanup");
    expect(missingRes.status).toBe(401);
    expect(missingRes.body.error.code).toBe("UNAUTHENTICATED");

    const wrongRes = await request(app)
      .post("/api/v1/internal/cron/cleanup")
      .set("x-cron-secret", "definitely-wrong-secret");
    expect(wrongRes.status).toBe(401);
    expect(wrongRes.body.error.code).toBe("UNAUTHENTICATED");

    const validRes = await request(app)
      .post("/api/v1/internal/cron/cleanup")
      .set("x-cron-secret", env.CRON_SECRET);
    expect(validRes.status).toBe(200);
    expect(validRes.headers["cache-control"]).toBe("private, no-store");
    expect(validRes.body.data).toEqual(
      expect.objectContaining({
        releasedBookings: expect.any(Number),
        cancelledOrders: expect.any(Number),
        deletedOtpCodes: expect.any(Number),
        deletedRefreshTokens: expect.any(Number),
      }),
    );
  });

  it("releases expired holds, cancels stale pending orders, deletes old OTP/refresh rows, and is idempotent on repeat runs", async () => {
    // Use a fixed clock in the future (2036) so we don't collide with any real rows,
    // wait: instead use `now` = current time so expired rows have timestamps in the past
    // and unexpired rows have timestamps in the far future!
    const now = new Date();
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
    const tenDaysAgo = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
    const oneHourAhead = new Date(now.getTime() + 60 * 60 * 1000);

    // Slot with 1 expired HELD booking (qty 2) + 1 active HELD booking (qty 1)
    const slot = await prisma.slot.create({
      data: {
        date: lagosDateToDbDate(slotDateStr),
        window: TimeWindow.MORNING,
        line: ProductionLine.CAKES,
        capacity: 5,
        booked: 3,
        isBlocked: false,
      },
    });
    createdSlotIds.push(slot.id);

    const staleOrder = await prisma.order.create({
      data: {
        orderNumber: `SM-${token.slice(0, 6).toUpperCase()}-STAL`,
        contactName: "Stale Order",
        contactEmail: `stale-${token}@sweetmoments.test`,
        contactPhone: "+2348030001111",
        fulfilment: Fulfilment.PICKUP,
        slotDate: lagosDateToDbDate(slotDateStr),
        slotWindow: TimeWindow.MORNING,
        subtotal: 4_000_000,
        deliveryFee: 0,
        total: 4_000_000,
        status: OrderStatus.PENDING_PAYMENT,
        paymentStatus: PaymentStatus.UNPAID,
        slotBookings: {
          create: {
            slotId: slot.id,
            quantity: 2,
            status: BookingStatus.HELD,
            expiresAt: oneHourAgo,
          },
        },
      },
    });

    const activeOrder = await prisma.order.create({
      data: {
        orderNumber: `SM-${token.slice(0, 6).toUpperCase()}-ACTV`,
        contactName: "Active Order",
        contactEmail: `active-${token}@sweetmoments.test`,
        contactPhone: "+2348030002222",
        fulfilment: Fulfilment.PICKUP,
        slotDate: lagosDateToDbDate(slotDateStr),
        slotWindow: TimeWindow.MORNING,
        subtotal: 4_000_000,
        deliveryFee: 0,
        total: 4_000_000,
        status: OrderStatus.PENDING_PAYMENT,
        paymentStatus: PaymentStatus.UNPAID,
        slotBookings: {
          create: {
            slotId: slot.id,
            quantity: 1,
            status: BookingStatus.HELD,
            expiresAt: oneHourAhead,
          },
        },
      },
    });
    createdOrderIds.push(staleOrder.id, activeOrder.id);

    await recordIpHold(
      `2001:db8:c1ea:${runId.slice(0, 4)}::1`,
      staleOrder.id,
      oneHourAgo.getTime(),
    );

    // Old OTP rows (expired > 1d ago, consumed > 1d ago) and fresh OTP row
    const [oldExpiredOtp, oldConsumedOtp, freshOtp] = await Promise.all([
      prisma.otpCode.create({
        data: {
          email: `otp1-${token}@sweetmoments.test`,
          purpose: OtpPurpose.EMAIL_VERIFY,
          codeHash: `hash-old-exp-${token}`,
          expiresAt: twoDaysAgo,
        },
      }),
      prisma.otpCode.create({
        data: {
          email: `otp2-${token}@sweetmoments.test`,
          purpose: OtpPurpose.EMAIL_VERIFY,
          codeHash: `hash-old-con-${token}`,
          expiresAt: oneHourAhead,
          consumedAt: twoDaysAgo,
        },
      }),
      prisma.otpCode.create({
        data: {
          email: `otp3-${token}@sweetmoments.test`,
          purpose: OtpPurpose.EMAIL_VERIFY,
          codeHash: `hash-fresh-${token}`,
          expiresAt: oneHourAhead,
        },
      }),
    ]);
    createdOtpIds.push(oldExpiredOtp.id, oldConsumedOtp.id, freshOtp.id);

    // Old RefreshToken rows (expired > 7d ago, revoked > 7d ago) and fresh RefreshToken row
    const [oldExpiredToken, oldRevokedToken, freshToken] = await Promise.all([
      prisma.refreshToken.create({
        data: {
          userId: fixtureUserId,
          tokenHash: `rt-old-exp-${token}`,
          expiresAt: tenDaysAgo,
        },
      }),
      prisma.refreshToken.create({
        data: {
          userId: fixtureUserId,
          tokenHash: `rt-old-rev-${token}`,
          expiresAt: oneHourAhead,
          revokedAt: tenDaysAgo,
        },
      }),
      prisma.refreshToken.create({
        data: {
          userId: fixtureUserId,
          tokenHash: `rt-fresh-${token}`,
          expiresAt: oneHourAhead,
        },
      }),
    ]);
    createdRefreshIds.push(
      oldExpiredToken.id,
      oldRevokedToken.id,
      freshToken.id,
    );

    // First cleanup run
    const firstCounts = await runCleanup(now);
    expect(firstCounts.releasedBookings).toBeGreaterThanOrEqual(1);
    expect(firstCounts.cancelledOrders).toBeGreaterThanOrEqual(1);
    expect(firstCounts.deletedOtpCodes).toBeGreaterThanOrEqual(2);
    expect(firstCounts.deletedRefreshTokens).toBeGreaterThanOrEqual(2);

    // Verify DB state
    const freshSlot = await prisma.slot.findUniqueOrThrow({
      where: { id: slot.id },
    });
    expect(freshSlot.booked).toBe(1); // 3 - 2 = 1 (active order untouched)

    const updatedStale = await prisma.order.findUniqueOrThrow({
      where: { id: staleOrder.id },
      include: { slotBookings: true, statusEvents: true },
    });
    expect(updatedStale.status).toBe(OrderStatus.CANCELLED);
    expect(updatedStale.slotBookings[0]!.status).toBe(BookingStatus.RELEASED);
    expect(updatedStale.statusEvents).toHaveLength(1);
    expect(updatedStale.statusEvents[0]!.status).toBe(OrderStatus.CANCELLED);

    const stillActive = await prisma.order.findUniqueOrThrow({
      where: { id: activeOrder.id },
      include: { slotBookings: true },
    });
    expect(stillActive.status).toBe(OrderStatus.PENDING_PAYMENT);
    expect(stillActive.slotBookings[0]!.status).toBe(BookingStatus.HELD);

    // Old OTP and refresh tokens deleted; fresh ones preserved
    expect(
      await prisma.otpCode.findMany({
        where: { id: { in: [oldExpiredOtp.id, oldConsumedOtp.id, freshOtp.id] } },
      }),
    ).toHaveLength(1);
    expect(
      await prisma.refreshToken.findMany({
        where: {
          id: { in: [oldExpiredToken.id, oldRevokedToken.id, freshToken.id] },
        },
      }),
    ).toHaveLength(1);

    // Second cleanup run must be idempotent (0 changes, booked still 1, no duplicate status events)
    const secondCounts = await runCleanup(now);
    expect(secondCounts).toEqual({
      releasedBookings: 0,
      cancelledOrders: 0,
      deletedOtpCodes: 0,
      deletedRefreshTokens: 0,
    });

    const slotAfterSecond = await prisma.slot.findUniqueOrThrow({
      where: { id: slot.id },
    });
    expect(slotAfterSecond.booked).toBe(1);

    const staleEventsAfterSecond = await prisma.orderStatusEvent.count({
      where: { orderId: staleOrder.id },
    });
    expect(staleEventsAfterSecond).toBe(1);
  });
});
