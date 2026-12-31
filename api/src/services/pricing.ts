import { z } from "zod";
import {
  Fulfilment,
  OptionGroup,
  type Prisma,
  ProductType,
  type ProductionLine,
} from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../middleware/error-handler.js";
import { getEarliestSlotStart } from "./slots.js";

export const MAX_ITEM_QUANTITY = 50;
export const MAX_PREVIEW_ITEMS = 50;
export const MAX_CAKE_MESSAGE_LENGTH = 40;

const REQUIRED_SINGLE_SELECT_GROUPS: readonly OptionGroup[] = [
  OptionGroup.FLAVOUR,
  OptionGroup.FILLING,
  OptionGroup.FROSTING,
  OptionGroup.VARIANT,
] as const;

const pricingItemSchema = z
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
  })
  .strict();

export const pricingPreviewSchema = z
  .object({
    items: z
      .array(pricingItemSchema)
      .min(1, "At least one item is required")
      .max(MAX_PREVIEW_ITEMS, `At most ${MAX_PREVIEW_ITEMS} items are allowed`),
    fulfilment: z.nativeEnum(Fulfilment).optional(),
    zoneId: z.string().trim().nullable().optional(),
    expectedTotal: z
      .number()
      .int("expectedTotal must be an integer in kobo")
      .min(0, "expectedTotal cannot be negative")
      .optional(),
  })
  .strict();

export type PricingPreviewInput = z.infer<typeof pricingPreviewSchema>;

export interface ResolvedOptionSelection {
  optionId: string;
  group: OptionGroup;
  name: string;
  priceDelta: number;
}

export interface PricedLine {
  index: number;
  productId: string;
  name: string;
  sizeName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  resolvedSelections: ResolvedOptionSelection[];
  productionLine: ProductionLine;
  leadTimeHours: number;
  earliestSlotStart: string;
}

export interface PricingWarning {
  code: "PRICE_CHANGED";
  message: string;
  newTotal: number;
}

export interface PricingPreviewResult {
  lines: PricedLine[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  earliestSlotStart: string;
  warnings: PricingWarning[];
}

interface LineValidationIssue {
  index: number;
  reason: string;
}

export type PricingDbClient = Prisma.TransactionClient | typeof prisma;

export async function previewPricing(
  input: PricingPreviewInput,
  now: Date = new Date(),
  db: PricingDbClient = prisma,
): Promise<PricingPreviewResult> {
  const uniqueProductIds = Array.from(
    new Set(input.items.map((item) => item.productId)),
  );

  const products = await db.product.findMany({
    where: {
      id: { in: uniqueProductIds },
    },
    select: {
      id: true,
      name: true,
      productType: true,
      productionLine: true,
      leadTimeHours: true,
      isActive: true,
      sizes: {
        select: {
          id: true,
          name: true,
          price: true,
        },
      },
      options: {
        select: {
          id: true,
          group: true,
          name: true,
          priceDelta: true,
          sortOrder: true,
          isDefault: true,
          isActive: true,
        },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      },
    },
  });

  const productById = new Map(products.map((product) => [product.id, product]));

  const lineErrors: LineValidationIssue[] = [];
  const pricedLines: PricedLine[] = [];
  let latestEarliestSlotMs = 0;

  for (let index = 0; index < input.items.length; index += 1) {
    const item = input.items[index]!;
    const product = productById.get(item.productId);

    if (!product) {
      lineErrors.push({
        index,
        reason: `Product "${item.productId}" was not found`,
      });
      continue;
    }

    if (!product.isActive) {
      lineErrors.push({
        index,
        reason: `Product "${product.name}" is inactive`,
      });
      continue;
    }

    const lineIssuesBefore = lineErrors.length;

    // Validate cake message
    const trimmedMessage = item.messageOnCake?.trim() ?? "";
    if (trimmedMessage.length > 0) {
      if (product.productType !== ProductType.CAKE) {
        lineErrors.push({
          index,
          reason: "messageOnCake is only allowed on CAKE products",
        });
      } else if (trimmedMessage.length > MAX_CAKE_MESSAGE_LENGTH) {
        lineErrors.push({
          index,
          reason: `messageOnCake must be at most ${MAX_CAKE_MESSAGE_LENGTH} characters`,
        });
      }
    }

    // Validate size belongs to product
    const size = product.sizes.find((s) => s.id === item.sizeId);
    if (!size) {
      lineErrors.push({
        index,
        reason: `Size "${item.sizeId}" does not belong to product "${product.name}"`,
      });
    }

    // Validate every selected option belongs to product, is active, and is not duplicated
    const optionById = new Map(product.options.map((opt) => [opt.id, opt]));
    const seenOptionIds = new Set<string>();
    const selectedByGroup = new Map<OptionGroup, Array<(typeof product.options)[number]>>();

    for (const optionId of item.selections) {
      if (seenOptionIds.has(optionId)) {
        lineErrors.push({
          index,
          reason: `Option "${optionId}" was selected more than once`,
        });
        continue;
      }
      seenOptionIds.add(optionId);

      const option = optionById.get(optionId);
      if (!option) {
        lineErrors.push({
          index,
          reason: `Option "${optionId}" does not belong to product "${product.name}"`,
        });
        continue;
      }

      if (!option.isActive) {
        lineErrors.push({
          index,
          reason: `Option "${option.name}" is inactive`,
        });
        continue;
      }

      const groupList = selectedByGroup.get(option.group) ?? [];
      groupList.push(option);
      selectedByGroup.set(option.group, groupList);
    }

    // Resolve required single-select option groups and optional ADD_ON group
    const activeByGroup = new Map<OptionGroup, Array<(typeof product.options)[number]>>();
    for (const opt of product.options) {
      if (!opt.isActive) {
        continue;
      }
      const list = activeByGroup.get(opt.group) ?? [];
      list.push(opt);
      activeByGroup.set(opt.group, list);
    }

    const resolvedSelections: ResolvedOptionSelection[] = [];

    for (const group of REQUIRED_SINGLE_SELECT_GROUPS) {
      const available = activeByGroup.get(group) ?? [];
      const selected = selectedByGroup.get(group) ?? [];

      if (selected.length > 1) {
        lineErrors.push({
          index,
          reason: `Only one option may be selected for ${group}`,
        });
        continue;
      }

      if (selected.length === 1) {
        const chosen = selected[0]!;
        resolvedSelections.push({
          optionId: chosen.id,
          group: chosen.group,
          name: chosen.name,
          priceDelta: chosen.priceDelta,
        });
        continue;
      }

      if (available.length > 0) {
        const defaultOption = available.find((opt) => opt.isDefault);
        if (!defaultOption) {
          lineErrors.push({
            index,
            reason: `A selection is required for ${group} and no default is configured`,
          });
          continue;
        }
        resolvedSelections.push({
          optionId: defaultOption.id,
          group: defaultOption.group,
          name: defaultOption.name,
          priceDelta: defaultOption.priceDelta,
        });
      }
    }

    const selectedAddOns = (selectedByGroup.get(OptionGroup.ADD_ON) ?? []).sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
    );
    for (const addOn of selectedAddOns) {
      resolvedSelections.push({
        optionId: addOn.id,
        group: addOn.group,
        name: addOn.name,
        priceDelta: addOn.priceDelta,
      });
    }

    if (lineErrors.length > lineIssuesBefore || !size) {
      continue;
    }

    const optionsDeltaSum = resolvedSelections.reduce(
      (sum, opt) => sum + opt.priceDelta,
      0,
    );
    const unitPrice = size.price + optionsDeltaSum;
    const lineTotal = unitPrice * item.quantity;

    const earliestSlotDate = getEarliestSlotStart(now, product.leadTimeHours);
    const earliestSlotMs = earliestSlotDate.getTime();
    if (earliestSlotMs > latestEarliestSlotMs) {
      latestEarliestSlotMs = earliestSlotMs;
    }

    pricedLines.push({
      index,
      productId: product.id,
      name: product.name,
      sizeName: size.name,
      quantity: item.quantity,
      unitPrice,
      lineTotal,
      resolvedSelections,
      productionLine: product.productionLine,
      leadTimeHours: product.leadTimeHours,
      earliestSlotStart: earliestSlotDate.toISOString(),
    });
  }

  if (lineErrors.length > 0) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "One or more items could not be priced",
      { lines: lineErrors },
    );
  }

  let deliveryFee = 0;
  if (input.fulfilment === Fulfilment.DELIVERY) {
    const normalizedZoneId = input.zoneId?.trim() ?? "";
    if (normalizedZoneId.length === 0) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Delivery zone is required when fulfilment is DELIVERY",
        { field: "zoneId" },
      );
    }

    const zone = await db.deliveryZone.findFirst({
      where: {
        id: normalizedZoneId,
        isActive: true,
      },
      select: {
        id: true,
        fee: true,
      },
    });

    if (!zone) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Selected delivery zone was not found or is inactive",
        { field: "zoneId" },
      );
    }

    deliveryFee = zone.fee;
  }

  const subtotal = pricedLines.reduce((sum, line) => sum + line.lineTotal, 0);
  const total = subtotal + deliveryFee;

  const warnings: PricingWarning[] = [];
  if (input.expectedTotal !== undefined && input.expectedTotal !== total) {
    warnings.push({
      code: "PRICE_CHANGED",
      message: "Total price differs from expectedTotal",
      newTotal: total,
    });
  }

  return {
    lines: pricedLines,
    subtotal,
    deliveryFee,
    total,
    earliestSlotStart: new Date(latestEarliestSlotMs).toISOString(),
    warnings,
  };
}
