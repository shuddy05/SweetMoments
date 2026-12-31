import crypto from "node:crypto";
import { z } from "zod";
import { DEFAULT_SLOT_CAPACITY } from "../config/capacity.js";
import {
  BookingStatus,
  Fulfilment,
  OrderStatus,
  PaymentStatus,
  Prisma,
  ProductionLine,
  TimeWindow,
} from "../generated/prisma/client.js";
import { normalizePhone } from "../lib/phone.js";
import { prisma } from "../lib/prisma.js";
import { signOrderAccessToken } from "../lib/tokens.js";
import type { OrderCaller } from "../middleware/auth.js";
import { AppError } from "../middleware/error-handler.js";
import {
  checkIpHoldCap,
  recordIpHold,
  releaseIpHold,
} from "../middleware/rate-limit.js";
import { normalizeEmail } from "./otp.js";
import {
  MAX_ITEM_QUANTITY,
  MAX_PREVIEW_ITEMS,
  previewPricing,
} from "./pricing.js";
import {
  addDaysToLagosDate,
  dbDateToLagosDate,
  formatLagosDate,
  getWindowStartUtc,
  lagosDateToDbDate,
  parseLagosDateString,
} from "./slots.js";

export const HOLD_TTL_MS = 10 * 60 * 1000;
export const MAX_ADVANCE_BOOKING_DAYS = 90;
export const PAID_CANCEL_MIN_NOTICE_MS = 48 * 60 * 60 * 1000;
export const MAX_ORDER_NUMBER_RETRIES = 5;

const ORDER_NUMBER_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

// Fixed processing order for production lines to eliminate multi-line deadlocks
const LINE_BOOKING_ORDER: readonly ProductionLine[] = [
  ProductionLine.CAKES,
  ProductionLine.HOT_PASTRIES,
  ProductionLine.CHILLED,
] as const;

const TX_OPTIONS = {
  timeout: 15_000,
  maxWait: 10_000,
} as const;

const orderItemInputSchema = z
  .object({
    productId: z.string().trim().min(1, "productId is required"),
    sizeId: z.string().trim().min(1, "sizeId is required"),
    quantity: z
      .number()
      .int("quantity must be an integer")
      .min(1, "quantity must be at least 1")
      .max(MAX_ITEM_QUANTITY, `quantity must be at most ${MAX_ITEM_QUANTITY}`),
    selections: z
      .array(z.string().trim().min(1, "Option ID cannot be empty"))
      .default([]),
    messageOnCake: z.string().nullable().optional(),
    notes: z.string().trim().max(300, "Item notes cannot exceed 300 characters").nullable().optional(),
  })
  .strict();

export const createOrderSchema = z
  .object({
    items: z
      .array(orderItemInputSchema)
      .min(1, "At least one item is required")
      .max(MAX_PREVIEW_ITEMS, `At most ${MAX_PREVIEW_ITEMS} items are allowed`),
    contact: z
      .object({
        name: z.string().trim().min(1, "Contact name is required").max(120),
        email: z.string().trim().email("Valid contact email is required").max(254),
        phone: z.string().trim().min(1, "Contact phone is required").max(32),
      })
      .strict(),
    fulfilment: z.nativeEnum(Fulfilment),
    zoneId: z.string().trim().nullable().optional(),
    deliveryAddress: z.string().trim().max(300).nullable().optional(),
    slotDate: z
      .string()
      .refine((value) => parseLagosDateString(value) !== null, {
        message: "slotDate must be a valid calendar date in YYYY-MM-DD format",
      }),
    slotWindow: z.nativeEnum(TimeWindow),
    expectedTotal: z
      .number()
      .int("expectedTotal must be an integer in kobo")
      .min(0, "expectedTotal cannot be negative"),
    notes: z.string().trim().max(500, "Order notes cannot exceed 500 characters").nullable().optional(),
  })
  .strict();

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

const positiveIntQuery = z
  .string()
  .regex(/^[1-9]\d*$/, "Must be a positive integer")
  .transform((value) => Number.parseInt(value, 10));

export const listOrdersQuerySchema = z
  .object({
    page: positiveIntQuery.default(1),
    pageSize: positiveIntQuery
      .transform((value) => Math.min(value, 48))
      .default(12),
  })
  .strict();

export const trackOrderQuerySchema = z
  .object({
    orderNumber: z.string().trim().min(1, "orderNumber is required").max(32),
    email: z.string().trim().email("Valid email is required").max(254),
  })
  .strict();

export const orderIdParamSchema = z.object({
  id: z.string().trim().min(1, "Order ID is required"),
});

export function generateOrderNumber(now: Date = new Date()): string {
  const lagosDate = formatLagosDate(now); // YYYY-MM-DD
  const yymmdd = `${lagosDate.slice(2, 4)}${lagosDate.slice(5, 7)}${lagosDate.slice(8, 10)}`;
  let suffix = "";
  for (let i = 0; i < 4; i += 1) {
    suffix += ORDER_NUMBER_ALPHABET[crypto.randomInt(0, ORDER_NUMBER_ALPHABET.length)]!;
  }
  return `SM-${yymmdd}-${suffix}`;
}

class OrderNumberCollisionError extends Error {
  constructor() {
    super("Order number collision");
    this.name = "OrderNumberCollisionError";
  }
}

export interface OrderItemSnapshotDto {
  id: string;
  productId: string;
  productName: string;
  sizeName: string;
  unitPrice: number;
  quantity: number;
  selections: Array<{ group: string; name: string; priceDelta: number }>;
  messageOnCake: string | null;
  notes: string | null;
}

export interface OrderDto {
  id: string;
  orderNumber: string;
  userId: string | null;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  fulfilment: Fulfilment;
  zoneId: string | null;
  deliveryAddress: string | null;
  slotDate: string;
  slotWindow: TimeWindow;
  subtotal: number;
  deliveryFee: number;
  total: number;
  amountPaid: number;
  notes: string | null;
  holdExpiresAt: string | null;
  createdAt: string;
  items: OrderItemSnapshotDto[];
  timeline?: Array<{
    status: OrderStatus;
    note: string | null;
    createdAt: string;
  }>;
  accessToken?: string;
}

export interface CreateOrderOptions {
  clientIp: string;
  userId?: string | null;
  now?: Date;
  generateNumber?: (now: Date, attempt: number) => string;
}

const ORDER_DETAIL_INCLUDE = {
  items: {
    orderBy: { id: "asc" as const },
  },
  slotBookings: {
    select: {
      id: true,
      slotId: true,
      quantity: true,
      status: true,
      expiresAt: true,
    },
  },
  statusEvents: {
    orderBy: { createdAt: "asc" as const },
    select: {
      status: true,
      note: true,
      createdAt: true,
    },
  },
} as const;

type LoadedOrder = Prisma.OrderGetPayload<{
  include: typeof ORDER_DETAIL_INCLUDE;
}>;

function serializeOrder(order: LoadedOrder, includeTimeline = false): OrderDto {
  const heldBookings = order.slotBookings.filter(
    (b) => b.status === BookingStatus.HELD,
  );
  const holdExpiresAt =
    heldBookings.length > 0
      ? new Date(
          Math.min(...heldBookings.map((b) => b.expiresAt.getTime())),
        ).toISOString()
      : null;

  const dto: OrderDto = {
    id: order.id,
    orderNumber: order.orderNumber,
    userId: order.userId,
    contactName: order.contactName,
    contactEmail: order.contactEmail,
    contactPhone: order.contactPhone,
    status: order.status,
    paymentStatus: order.paymentStatus,
    fulfilment: order.fulfilment,
    zoneId: order.zoneId,
    deliveryAddress: order.deliveryAddress,
    slotDate: dbDateToLagosDate(order.slotDate),
    slotWindow: order.slotWindow,
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    total: order.total,
    amountPaid: order.amountPaid,
    notes: order.notes,
    holdExpiresAt,
    createdAt: order.createdAt.toISOString(),
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      sizeName: item.sizeName,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      selections: item.selections as Array<{
        group: string;
        name: string;
        priceDelta: number;
      }>,
      messageOnCake: item.messageOnCake,
      notes: item.notes,
    })),
  };

  if (includeTimeline) {
    dto.timeline = order.statusEvents.map((event) => ({
      status: event.status,
      note: event.note,
      createdAt: event.createdAt.toISOString(),
    }));
  }

  return dto;
}

export async function createOrder(
  input: CreateOrderInput,
  options: CreateOrderOptions,
): Promise<OrderDto> {
  const now = options.now ?? new Date();
  const normalizedPhone = normalizePhone(input.contact.phone);
  const normalizedEmail = normalizeEmail(input.contact.email);
  const trimmedOrderNotes = input.notes?.trim() || null;

  // Rule 2: DELIVERY requires an active zoneId and a non-empty deliveryAddress; PICKUP ignores both.
  const isDelivery = input.fulfilment === Fulfilment.DELIVERY;
  const deliveryZoneId = isDelivery ? (input.zoneId?.trim() || null) : null;
  const deliveryAddress = isDelivery
    ? (input.deliveryAddress?.trim() || null)
    : null;

  if (isDelivery) {
    if (!deliveryZoneId) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Delivery zone is required for DELIVERY fulfilment",
        { field: "zoneId" },
      );
    }
    if (!deliveryAddress) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Delivery address is required for DELIVERY fulfilment",
        { field: "deliveryAddress" },
      );
    }
  }

  // Rule 3 (part 1): chosen slot window must not be in the past and must be within 90 days.
  const chosenWindowStart = getWindowStartUtc(input.slotDate, input.slotWindow);
  if (chosenWindowStart.getTime() < now.getTime()) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Selected delivery or pickup slot is in the past",
      { field: "slotDate" },
    );
  }

  const maxAllowedDate = addDaysToLagosDate(
    formatLagosDate(now),
    MAX_ADVANCE_BOOKING_DAYS,
  );
  if (input.slotDate > maxAllowedDate) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `Selected slot date cannot be more than ${MAX_ADVANCE_BOOKING_DAYS} days in advance`,
      { field: "slotDate", maxDate: maxAllowedDate },
    );
  }

  // Rule 7: enforce active-hold cap per IP outside the DB transaction, before it starts.
  await checkIpHoldCap(options.clientIp, now);

  const slotDbDate = lagosDateToDbDate(input.slotDate);
  const holdExpiresAt = new Date(now.getTime() + HOLD_TTL_MS);
  const generateNum =
    options.generateNumber ?? ((ts: Date) => generateOrderNumber(ts));

  let createdOrder: LoadedOrder | null = null;

  for (let attempt = 0; attempt <= MAX_ORDER_NUMBER_RETRIES; attempt += 1) {
    const orderNumber = generateNum(now, attempt);

    try {
      createdOrder = await prisma.$transaction(async (tx) => {
        // 1. Re-price inside the transaction using the shared pricing service
        const pricing = await previewPricing(
          {
            items: input.items.map((item) => ({
              productId: item.productId,
              sizeId: item.sizeId,
              quantity: item.quantity,
              selections: item.selections,
              messageOnCake: item.messageOnCake,
            })),
            fulfilment: input.fulfilment,
            zoneId: deliveryZoneId,
          },
          now,
          tx,
        );

        if (pricing.total !== input.expectedTotal) {
          throw new AppError(
            409,
            "PRICE_CHANGED",
            "Order total has changed since your cart was priced",
            {
              expectedTotal: input.expectedTotal,
              newTotal: pricing.total,
            },
          );
        }

        // 3 (part 2). Lead time check against server-computed earliestSlotStart
        const earliestSlotStartMs = new Date(pricing.earliestSlotStart).getTime();
        if (chosenWindowStart.getTime() < earliestSlotStartMs) {
          throw new AppError(
            409,
            "LEAD_TIME_NOT_MET",
            "Selected slot does not meet product lead time requirements",
            {
              earliestSlotStart: pricing.earliestSlotStart,
            },
          );
        }

        // 4. Group production units by line in fixed order (CAKES -> HOT_PASTRIES -> CHILLED)
        const unitsByLine = new Map<ProductionLine, number>();
        for (const line of pricing.lines) {
          unitsByLine.set(
            line.productionLine,
            (unitsByLine.get(line.productionLine) ?? 0) + line.quantity,
          );
        }

        const bookedSlots: Array<{ slotId: string; quantity: number }> = [];

        // 5. Ensure Slot row exists, lazily reclaim expired holds, and book atomically
        for (const line of LINE_BOOKING_ORDER) {
          const units = unitsByLine.get(line);
          if (!units || units <= 0) {
            continue;
          }

          await tx.slot.createMany({
            data: [
              {
                date: slotDbDate,
                window: input.slotWindow,
                line,
                capacity: DEFAULT_SLOT_CAPACITY[line],
                booked: 0,
                isBlocked: false,
              },
            ],
            skipDuplicates: true,
          });

          const slot = await tx.slot.findUniqueOrThrow({
            where: {
              date_window_line: {
                date: slotDbDate,
                window: input.slotWindow,
                line,
              },
            },
            select: { id: true },
          });

          // Reclaim expired holds for this slot atomically in one statement
          await tx.$executeRaw`
            WITH released AS (
              UPDATE "SlotBooking"
              SET "status" = 'RELEASED'::"BookingStatus"
              WHERE "slotId" = ${slot.id}
                AND "status" = 'HELD'::"BookingStatus"
                AND "expiresAt" <= ${now}
              RETURNING "quantity"
            )
            UPDATE "Slot"
            SET "booked" = "booked" - COALESCE((SELECT SUM("quantity") FROM released), 0)
            WHERE "id" = ${slot.id}
          `;

          // Atomic capacity booking; affected row count (0 or 1) verifies success
          const updatedRows = await tx.$executeRaw`
            UPDATE "Slot"
            SET "booked" = "booked" + ${units}
            WHERE "id" = ${slot.id}
              AND NOT "isBlocked"
              AND "booked" + ${units} <= "capacity"
          `;

          if (updatedRows === 0) {
            const currentSlot = await tx.slot.findUnique({
              where: { id: slot.id },
              select: { isBlocked: true },
            });
            if (currentSlot?.isBlocked) {
              throw new AppError(
                409,
                "SLOT_BLOCKED",
                `The selected slot is blocked for ${line}`,
                { line, date: input.slotDate, window: input.slotWindow },
              );
            }
            throw new AppError(
              409,
              "SLOT_FULL",
              `Not enough capacity remaining for ${line} in the selected slot`,
              { line, date: input.slotDate, window: input.slotWindow },
            );
          }

          bookedSlots.push({ slotId: slot.id, quantity: units });
        }

        // 6. Create Order, snapshot OrderItems, SlotBookings, and initial OrderStatusEvent
        try {
          return await tx.order.create({
            data: {
              orderNumber,
              userId: options.userId ?? null,
              contactName: input.contact.name,
              contactEmail: normalizedEmail,
              contactPhone: normalizedPhone,
              fulfilment: input.fulfilment,
              zoneId: deliveryZoneId,
              deliveryAddress,
              slotDate: slotDbDate,
              slotWindow: input.slotWindow,
              subtotal: pricing.subtotal,
              deliveryFee: pricing.deliveryFee,
              total: pricing.total,
              amountPaid: 0,
              status: OrderStatus.PENDING_PAYMENT,
              paymentStatus: PaymentStatus.UNPAID,
              notes: trimmedOrderNotes,
              items: {
                create: pricing.lines.map((pricedLine) => {
                  const rawItem = input.items[pricedLine.index]!;
                  const trimmedMessage = rawItem.messageOnCake?.trim() || null;
                  const trimmedItemNotes = rawItem.notes?.trim() || null;
                  return {
                    productId: pricedLine.productId,
                    productName: pricedLine.name,
                    sizeName: pricedLine.sizeName,
                    unitPrice: pricedLine.unitPrice,
                    quantity: pricedLine.quantity,
                    selections: pricedLine.resolvedSelections.map((sel) => ({
                      group: sel.group,
                      name: sel.name,
                      priceDelta: sel.priceDelta,
                    })),
                    messageOnCake: trimmedMessage,
                    notes: trimmedItemNotes,
                  };
                }),
              },
              slotBookings: {
                create: bookedSlots.map((booking) => ({
                  slotId: booking.slotId,
                  quantity: booking.quantity,
                  status: BookingStatus.HELD,
                  expiresAt: holdExpiresAt,
                })),
              },
              statusEvents: {
                create: {
                  status: OrderStatus.PENDING_PAYMENT,
                  note: "Order created; slot held for 10 minutes",
                  actorId: options.userId ?? null,
                },
              },
            },
            include: ORDER_DETAIL_INCLUDE,
          });
        } catch (err) {
          if (
            err instanceof Prisma.PrismaClientKnownRequestError &&
            err.code === "P2002"
          ) {
            throw new OrderNumberCollisionError();
          }
          throw err;
        }
      }, TX_OPTIONS);

      break;
    } catch (err) {
      if (err instanceof OrderNumberCollisionError) {
        if (attempt < MAX_ORDER_NUMBER_RETRIES) {
          continue;
        }
        throw new AppError(
          500,
          "INTERNAL_ERROR",
          "Failed to generate a unique order number after multiple attempts",
        );
      }
      throw err;
    }
  }

  if (!createdOrder) {
    throw new AppError(500, "INTERNAL_ERROR", "Order creation did not complete");
  }

  // Record active hold in IP cap only after the DB transaction committed
  await recordIpHold(options.clientIp, createdOrder.id, holdExpiresAt.getTime());

  const dto = serializeOrder(createdOrder, true);
  if (!options.userId) {
    dto.accessToken = await signOrderAccessToken(createdOrder.id);
  }
  return dto;
}

export async function listCustomerOrders(
  userId: string,
  page: number,
  pageSize: number,
): Promise<{
  items: OrderDto[];
  meta: { page: number; pageSize: number; total: number };
}> {
  const [total, orders] = await Promise.all([
    prisma.order.count({ where: { userId } }),
    prisma.order.findMany({
      where: { userId },
      include: ORDER_DETAIL_INCLUDE,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return {
    items: orders.map((order) => serializeOrder(order, false)),
    meta: { page, pageSize, total },
  };
}

export async function getOrderForCaller(
  orderId: string,
  caller: OrderCaller,
): Promise<OrderDto> {
  if (caller.kind === "order" && caller.orderId !== orderId) {
    throw new AppError(404, "NOT_FOUND", "Order not found");
  }

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: ORDER_DETAIL_INCLUDE,
  });

  if (!order) {
    throw new AppError(404, "NOT_FOUND", "Order not found");
  }

  if (caller.kind === "user" && order.userId !== caller.user.id) {
    throw new AppError(404, "NOT_FOUND", "Order not found");
  }

  return serializeOrder(order, true);
}

export interface OrderTrackingDto {
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  slotDate: string;
  slotWindow: TimeWindow;
  fulfilment: Fulfilment;
  items: Array<{
    name: string;
    sizeName: string;
    quantity: number;
  }>;
  timeline: Array<{
    status: OrderStatus;
    note: string | null;
    createdAt: string;
  }>;
}

export async function trackOrder(
  orderNumber: string,
  email: string,
): Promise<OrderTrackingDto> {
  const normalizedNumber = orderNumber.trim().toUpperCase();
  const normalizedEmail = normalizeEmail(email);

  const order = await prisma.order.findFirst({
    where: {
      orderNumber: normalizedNumber,
      contactEmail: {
        equals: normalizedEmail,
        mode: "insensitive",
      },
    },
    select: {
      orderNumber: true,
      status: true,
      paymentStatus: true,
      slotDate: true,
      slotWindow: true,
      fulfilment: true,
      items: {
        orderBy: { id: "asc" },
        select: {
          productName: true,
          sizeName: true,
          quantity: true,
        },
      },
      statusEvents: {
        orderBy: { createdAt: "asc" },
        select: {
          status: true,
          note: true,
          createdAt: true,
        },
      },
    },
  });

  if (!order) {
    throw new AppError(404, "NOT_FOUND", "Order not found");
  }

  return {
    orderNumber: order.orderNumber,
    status: order.status,
    paymentStatus: order.paymentStatus,
    slotDate: dbDateToLagosDate(order.slotDate),
    slotWindow: order.slotWindow,
    fulfilment: order.fulfilment,
    items: order.items.map((item) => ({
      name: item.productName,
      sizeName: item.sizeName,
      quantity: item.quantity,
    })),
    timeline: order.statusEvents.map((event) => ({
      status: event.status,
      note: event.note,
      createdAt: event.createdAt.toISOString(),
    })),
  };
}

export async function cancelOrderForCaller(
  orderId: string,
  caller: OrderCaller,
  now: Date = new Date(),
): Promise<OrderDto> {
  if (caller.kind === "order" && caller.orderId !== orderId) {
    throw new AppError(404, "NOT_FOUND", "Order not found");
  }

  const cancelledOrder = await prisma.$transaction(async (tx) => {
    // Lock the Order row so concurrent cancellations cannot double-release capacity
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE
    `;

    if (locked.length === 0) {
      throw new AppError(404, "NOT_FOUND", "Order not found");
    }

    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: ORDER_DETAIL_INCLUDE,
    });

    if (!order) {
      throw new AppError(404, "NOT_FOUND", "Order not found");
    }

    if (caller.kind === "user" && order.userId !== caller.user.id) {
      throw new AppError(404, "NOT_FOUND", "Order not found");
    }

    let eventNote: string;
    let releasableStatuses: BookingStatus[];

    if (order.status === OrderStatus.PENDING_PAYMENT) {
      eventNote = "Cancelled by customer";
      releasableStatuses = [BookingStatus.HELD];
    } else if (
      order.status === OrderStatus.PAID ||
      order.status === OrderStatus.ACCEPTED
    ) {
      const slotWindowStart = getWindowStartUtc(
        dbDateToLagosDate(order.slotDate),
        order.slotWindow,
      );
      if (slotWindowStart.getTime() - now.getTime() < PAID_CANCEL_MIN_NOTICE_MS) {
        throw new AppError(
          409,
          "CONFLICT",
          "Paid or accepted orders within 48 hours of the slot cannot be cancelled online. Please contact the bakery for assistance.",
        );
      }
      eventNote = "refund required";
      releasableStatuses = [BookingStatus.HELD, BookingStatus.CONFIRMED];
    } else {
      throw new AppError(
        409,
        "CONFLICT",
        `Order cannot be cancelled while in status ${order.status}`,
      );
    }

    // Release active bookings in deterministic slotId order and decrement Slot.booked
    const bookingsToRelease = order.slotBookings
      .filter((booking) => releasableStatuses.includes(booking.status))
      .sort((a, b) => a.slotId.localeCompare(b.slotId));

    for (const booking of bookingsToRelease) {
      const released = await tx.slotBooking.updateMany({
        where: {
          id: booking.id,
          status: { in: releasableStatuses },
        },
        data: {
          status: BookingStatus.RELEASED,
        },
      });

      if (released.count === 1) {
        await tx.$executeRaw`
          UPDATE "Slot"
          SET "booked" = "booked" - ${booking.quantity}
          WHERE "id" = ${booking.slotId}
        `;
      }
    }

    await tx.order.update({
      where: { id: order.id },
      data: {
        status: OrderStatus.CANCELLED,
        statusEvents: {
          create: {
            status: OrderStatus.CANCELLED,
            note: eventNote,
            actorId: caller.kind === "user" ? caller.user.id : null,
          },
        },
      },
    });

    return tx.order.findUniqueOrThrow({
      where: { id: order.id },
      include: ORDER_DETAIL_INCLUDE,
    });
  }, TX_OPTIONS);

  await releaseIpHold(cancelledOrder.id);
  return serializeOrder(cancelledOrder, true);
}
