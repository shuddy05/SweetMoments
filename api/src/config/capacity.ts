import { ProductionLine } from "../generated/prisma/client.js";

/**
 * Default per-window production capacity (in production units) when no custom
 * `Slot` row exists in the database for a given date, window, and line.
 *
 * Each cart line's quantity counts as that many units (a pastry pack counts as
 * 1 unit per pack).
 */
export const DEFAULT_SLOT_CAPACITY: Record<ProductionLine, number> = {
  [ProductionLine.CAKES]: 3,
  [ProductionLine.HOT_PASTRIES]: 8,
  [ProductionLine.CHILLED]: 10,
};
