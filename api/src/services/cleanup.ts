import { OrderStatus } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { releaseIpHold } from "../middleware/rate-limit.js";

const OTP_RETENTION_MS = 24 * 60 * 60 * 1000; // 1 day
const REFRESH_TOKEN_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface CleanupCounts {
  releasedBookings: number;
  cancelledOrders: number;
  deletedOtpCodes: number;
  deletedRefreshTokens: number;
}

export async function runCleanup(now: Date = new Date()): Promise<CleanupCounts> {
  const otpCutoff = new Date(now.getTime() - OTP_RETENTION_MS);
  const refreshTokenCutoff = new Date(now.getTime() - REFRESH_TOKEN_RETENTION_MS);

  const { releasedBookings, cancelledOrderIds, affectedOrderIds } =
    await prisma.$transaction(
      async (tx) => {
        // 1. Atomically release expired HELD bookings and decrement Slot.booked
        const released = await tx.$queryRaw<
          Array<{ id: string; orderId: string }>
        >`
          WITH released AS (
            UPDATE "SlotBooking"
            SET "status" = 'RELEASED'::"BookingStatus"
            WHERE "status" = 'HELD'::"BookingStatus"
              AND "expiresAt" <= ${now}
            RETURNING "id", "slotId", "orderId", "quantity"
          ),
          per_slot AS (
            SELECT "slotId", SUM("quantity")::int AS "qty"
            FROM released
            GROUP BY "slotId"
          ),
          updated_slots AS (
            UPDATE "Slot" s
            SET "booked" = s."booked" - ps."qty"
            FROM per_slot ps
            WHERE s."id" = ps."slotId"
            RETURNING s."id"
          )
          SELECT "id", "orderId" FROM released
        `;

        // 2. Atomically cancel PENDING_PAYMENT orders whose bookings are all RELEASED
        const cancelled = await tx.$queryRaw<Array<{ id: string }>>`
          UPDATE "Order" o
          SET "status" = 'CANCELLED'::"OrderStatus",
              "updatedAt" = ${now}
          WHERE o."status" = 'PENDING_PAYMENT'::"OrderStatus"
            AND EXISTS (
              SELECT 1 FROM "SlotBooking" b
              WHERE b."orderId" = o."id"
            )
            AND NOT EXISTS (
              SELECT 1 FROM "SlotBooking" b
              WHERE b."orderId" = o."id"
                AND b."status" <> 'RELEASED'::"BookingStatus"
            )
          RETURNING o."id"
        `;

        if (cancelled.length > 0) {
          await tx.orderStatusEvent.createMany({
            data: cancelled.map((row) => ({
              orderId: row.id,
              status: OrderStatus.CANCELLED,
              note: "Slot hold expired",
              actorId: null,
            })),
          });
        }

        const orderIdSet = new Set<string>();
        for (const row of released) {
          orderIdSet.add(row.orderId);
        }
        for (const row of cancelled) {
          orderIdSet.add(row.id);
        }

        return {
          releasedBookings: released.length,
          cancelledOrderIds: cancelled.map((row) => row.id),
          affectedOrderIds: Array.from(orderIdSet),
        };
      },
      { timeout: 15_000, maxWait: 10_000 },
    );

  // Remove IP-cap entries for any expired/cancelled orders outside the transaction
  await Promise.all(affectedOrderIds.map((orderId) => releaseIpHold(orderId)));

  // 3. Delete OtpCode rows expired or consumed more than 1 day ago
  const deletedOtpResult = await prisma.otpCode.deleteMany({
    where: {
      OR: [
        { expiresAt: { lt: otpCutoff } },
        { consumedAt: { lt: otpCutoff } },
      ],
    },
  });

  // 4. Delete RefreshToken rows expired or revoked more than 7 days ago
  const deletedRefreshResult = await prisma.refreshToken.deleteMany({
    where: {
      OR: [
        { expiresAt: { lt: refreshTokenCutoff } },
        { revokedAt: { lt: refreshTokenCutoff } },
      ],
    },
  });

  return {
    releasedBookings,
    cancelledOrders: cancelledOrderIds.length,
    deletedOtpCodes: deletedOtpResult.count,
    deletedRefreshTokens: deletedRefreshResult.count,
  };
}
