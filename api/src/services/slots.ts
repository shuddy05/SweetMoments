import { z } from "zod";
import { DEFAULT_SLOT_CAPACITY } from "../config/capacity.js";
import {
  BookingStatus,
  ProductionLine,
  TimeWindow,
} from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";

/**
 * Africa/Lagos observes West Africa Time (UTC+1) all year with no daylight
 * saving time, so a fixed +1 hour offset is exact for all calendar dates.
 */
export const LAGOS_OFFSET_HOURS = 1;
export const LAGOS_OFFSET_MS = LAGOS_OFFSET_HOURS * 60 * 60 * 1000;
const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

export const MAX_AVAILABILITY_RANGE_DAYS = 31;
export const MAX_MIN_LEAD_HOURS = 336;

export interface TimeWindowSpec {
  window: TimeWindow;
  start: string;
  end: string;
  startHour: number;
  endHour: number;
}

export const TIME_WINDOWS: readonly TimeWindowSpec[] = [
  {
    window: TimeWindow.MORNING,
    start: "10:00",
    end: "13:00",
    startHour: 10,
    endHour: 13,
  },
  {
    window: TimeWindow.AFTERNOON,
    start: "13:00",
    end: "16:00",
    startHour: 13,
    endHour: 16,
  },
  {
    window: TimeWindow.EVENING,
    start: "16:00",
    end: "19:00",
    startHour: 16,
    endHour: 19,
  },
] as const;

const TIME_WINDOW_BY_ENUM: Record<TimeWindow, TimeWindowSpec> = {
  [TimeWindow.MORNING]: TIME_WINDOWS[0]!,
  [TimeWindow.AFTERNOON]: TIME_WINDOWS[1]!,
  [TimeWindow.EVENING]: TIME_WINDOWS[2]!,
};

export const ALL_PRODUCTION_LINES: readonly ProductionLine[] = [
  ProductionLine.CAKES,
  ProductionLine.HOT_PASTRIES,
  ProductionLine.CHILLED,
] as const;

const PRODUCTION_LINE_SET = new Set<string>(ALL_PRODUCTION_LINES);

export interface LagosDateParts {
  year: number;
  month: number;
  day: number;
}

/**
 * Parses and validates a strict `YYYY-MM-DD` calendar date string.
 * Returns null if the format is invalid or the date does not exist (e.g. 2027-02-30).
 */
export function parseLagosDateString(value: string): LagosDateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }

  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = Number.parseInt(match[3]!, 10);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatDateParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
}

/**
 * Formats a UTC Date instant as a `YYYY-MM-DD` calendar date in Africa/Lagos (UTC+1).
 */
export function formatLagosDate(instant: Date): string {
  const shifted = new Date(instant.getTime() + LAGOS_OFFSET_MS);
  return formatDateParts(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  );
}

/**
 * Converts a Lagos `YYYY-MM-DD` string to a UTC-midnight Date suitable for
 * Prisma `@db.Date` columns.
 */
export function lagosDateToDbDate(lagosDate: string): Date {
  const parts = parseLagosDateString(lagosDate);
  if (!parts) {
    throw new Error(`Invalid Lagos date string: ${lagosDate}`);
  }
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
}

/**
 * Converts a Prisma `@db.Date` value (UTC midnight) to its `YYYY-MM-DD` string.
 */
export function dbDateToLagosDate(dbDate: Date): string {
  return formatDateParts(
    dbDate.getUTCFullYear(),
    dbDate.getUTCMonth() + 1,
    dbDate.getUTCDate(),
  );
}

/**
 * Adds a signed integer number of days to a `YYYY-MM-DD` Lagos date.
 */
export function addDaysToLagosDate(lagosDate: string, days: number): string {
  const base = lagosDateToDbDate(lagosDate);
  const shifted = new Date(base.getTime() + days * MS_PER_DAY);
  return dbDateToLagosDate(shifted);
}

/**
 * Returns the inclusive day count between `from` and `to` (both `YYYY-MM-DD`).
 */
export function countInclusiveLagosDays(from: string, to: string): number {
  const startMs = lagosDateToDbDate(from).getTime();
  const endMs = lagosDateToDbDate(to).getTime();
  return Math.round((endMs - startMs) / MS_PER_DAY) + 1;
}

/**
 * Generates an ordered list of `YYYY-MM-DD` strings from `from` through `to` inclusive.
 */
export function listLagosDateRange(from: string, to: string): string[] {
  const totalDays = countInclusiveLagosDays(from, to);
  const dates: string[] = [];
  for (let i = 0; i < totalDays; i += 1) {
    dates.push(addDaysToLagosDate(from, i));
  }
  return dates;
}

/**
 * Computes the UTC instant when a Lagos slot window starts.
 * E.g. 2027-01-05 MORNING (10:00 WAT) -> 2027-01-05T09:00:00.000Z.
 */
export function getWindowStartUtc(lagosDate: string, window: TimeWindow): Date {
  const parts = parseLagosDateString(lagosDate);
  if (!parts) {
    throw new Error(`Invalid Lagos date string: ${lagosDate}`);
  }
  const spec = TIME_WINDOW_BY_ENUM[window];
  const lagosWallUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    spec.startHour,
    0,
    0,
    0,
  );
  return new Date(lagosWallUtcMs - LAGOS_OFFSET_MS);
}

/**
 * Computes the earliest eligible slot window start (as a UTC Date) for a given
 * `now` and `leadTimeHours`: computes `now + leadTimeHours`, then rounds up to
 * the first Lagos slot window start at or after that instant.
 */
export function getEarliestSlotStart(now: Date, leadTimeHours: number): Date {
  const readyAtMs = now.getTime() + leadTimeHours * MS_PER_HOUR;
  const readyAt = new Date(readyAtMs);
  const lagosDate = formatLagosDate(readyAt);

  for (const spec of TIME_WINDOWS) {
    const windowStart = getWindowStartUtc(lagosDate, spec.window);
    if (windowStart.getTime() >= readyAtMs) {
      return windowStart;
    }
  }

  const nextDate = addDaysToLagosDate(lagosDate, 1);
  return getWindowStartUtc(nextDate, TimeWindow.MORNING);
}

/**
 * Lazy hold expiry formula:
 * `remaining = capacity - booked + expiredHeldQty`, clamped to `[0, capacity]`.
 *
 * Unexpired `HELD` bookings and `CONFIRMED` bookings remain counted in `booked`,
 * while expired `HELD` bookings (`expiresAt <= now`) are added back so capacity
 * frees up immediately without waiting for a cleanup job.
 */
export function calculateRemainingCapacity(
  capacity: number,
  booked: number,
  expiredHeldQty: number,
): number {
  const safeCapacity = Math.max(0, capacity);
  const raw = safeCapacity - booked + expiredHeldQty;
  return Math.max(0, Math.min(safeCapacity, raw));
}

const lagosDateParam = z
  .string()
  .refine((value) => parseLagosDateString(value) !== null, {
    message: "Must be a valid calendar date in YYYY-MM-DD format",
  });

const linesParam = z
  .string()
  .optional()
  .transform((value, ctx): ProductionLine[] => {
    if (value === undefined) {
      return [...ALL_PRODUCTION_LINES];
    }

    const parts = value.split(",");
    if (parts.length === 0 || value.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "lines must be a comma-separated list of CAKES, HOT_PASTRIES, CHILLED",
      });
      return z.NEVER;
    }

    const result: ProductionLine[] = [];
    const seen = new Set<ProductionLine>();

    for (const rawPart of parts) {
      const part = rawPart.trim();
      if (!PRODUCTION_LINE_SET.has(part)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Invalid production line: "${part}"`,
        });
        return z.NEVER;
      }
      const line = part as ProductionLine;
      if (!seen.has(line)) {
        seen.add(line);
        result.push(line);
      }
    }

    return result;
  });

const minLeadHoursParam = z
  .string()
  .regex(/^\d+$/, "minLeadHours must be an integer between 0 and 336")
  .transform((value) => Number.parseInt(value, 10))
  .refine((value) => value >= 0 && value <= MAX_MIN_LEAD_HOURS, {
    message: `minLeadHours must be between 0 and ${MAX_MIN_LEAD_HOURS}`,
  })
  .optional()
  .default(0);

export const slotAvailabilityQuerySchema = z
  .object({
    from: lagosDateParam,
    to: lagosDateParam,
    lines: linesParam,
    minLeadHours: minLeadHoursParam,
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!parseLagosDateString(data.from) || !parseLagosDateString(data.to)) {
      return;
    }

    if (data.to < data.from) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["to"],
        message: "`to` must be on or after `from`",
      });
      return;
    }

    const inclusiveDays = countInclusiveLagosDays(data.from, data.to);
    if (inclusiveDays > MAX_AVAILABILITY_RANGE_DAYS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["to"],
        message: `Date range cannot exceed ${MAX_AVAILABILITY_RANGE_DAYS} days`,
      });
    }
  });

export type SlotAvailabilityQuery = z.infer<typeof slotAvailabilityQuerySchema>;

export interface SlotLineAvailability {
  capacity: number;
  remaining: number;
  isBlocked: boolean;
  isAvailable: boolean;
}

export interface SlotWindowAvailability {
  window: TimeWindow;
  start: string;
  end: string;
  lines: Partial<Record<ProductionLine, SlotLineAvailability>>;
}

export interface SlotDateAvailability {
  date: string;
  windows: SlotWindowAvailability[];
}

function slotLookupKey(
  date: string,
  window: TimeWindow,
  line: ProductionLine,
): string {
  return `${date}|${window}|${line}`;
}

export async function getSlotAvailability(
  query: SlotAvailabilityQuery,
  now: Date = new Date(),
): Promise<SlotDateAvailability[]> {
  const fromDbDate = lagosDateToDbDate(query.from);
  const toDbDate = lagosDateToDbDate(query.to);

  const slots = await prisma.slot.findMany({
    where: {
      date: {
        gte: fromDbDate,
        lte: toDbDate,
      },
      line: {
        in: query.lines,
      },
    },
    select: {
      id: true,
      date: true,
      window: true,
      line: true,
      capacity: true,
      booked: true,
      isBlocked: true,
    },
  });

  const expiredBySlotId = new Map<string, number>();
  if (slots.length > 0) {
    const expiredHolds = await prisma.slotBooking.groupBy({
      by: ["slotId"],
      where: {
        slotId: {
          in: slots.map((slot) => slot.id),
        },
        status: BookingStatus.HELD,
        expiresAt: {
          lte: now,
        },
      },
      _sum: {
        quantity: true,
      },
    });

    for (const row of expiredHolds) {
      expiredBySlotId.set(row.slotId, row._sum.quantity ?? 0);
    }
  }

  const slotMap = new Map<string, (typeof slots)[number]>();
  for (const slot of slots) {
    const key = slotLookupKey(dbDateToLagosDate(slot.date), slot.window, slot.line);
    slotMap.set(key, slot);
  }

  const minAllowedStartMs = now.getTime() + query.minLeadHours * MS_PER_HOUR;
  const dates = listLagosDateRange(query.from, query.to);

  return dates.map((date) => ({
    date,
    windows: TIME_WINDOWS.map((spec) => {
      const windowStartMs = getWindowStartUtc(date, spec.window).getTime();
      const meetsLeadTime = windowStartMs >= minAllowedStartMs;

      const linesResult: Partial<Record<ProductionLine, SlotLineAvailability>> = {};
      for (const line of query.lines) {
        const slot = slotMap.get(slotLookupKey(date, spec.window, line));
        const capacity = slot ? slot.capacity : DEFAULT_SLOT_CAPACITY[line];
        const booked = slot ? slot.booked : 0;
        const isBlocked = slot ? slot.isBlocked : false;
        const expiredHeldQty = slot ? (expiredBySlotId.get(slot.id) ?? 0) : 0;
        const remaining = calculateRemainingCapacity(
          capacity,
          booked,
          expiredHeldQty,
        );
        const isAvailable = !isBlocked && remaining > 0 && meetsLeadTime;

        linesResult[line] = {
          capacity,
          remaining,
          isBlocked,
          isAvailable,
        };
      }

      return {
        window: spec.window,
        start: spec.start,
        end: spec.end,
        lines: linesResult,
      };
    }),
  }));
}
