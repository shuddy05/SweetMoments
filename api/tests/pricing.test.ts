import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  Fulfilment,
  OptionGroup,
  ProductionLine,
  ProductType,
} from "../src/generated/prisma/client.js";
import { prisma } from "../src/lib/prisma.js";
import { previewPricing } from "../src/services/pricing.js";

const runId = crypto.randomBytes(4).toString("hex");
const token = `prcfix${runId}`;
const app = createApp();
const testIp = `2001:db8:9a1c:${runId.slice(0, 4)}::1`;

interface PricingFixtures {
  categoryId: string;
  activeZoneId: string;
  inactiveZoneId: string;
  cakeId: string;
  cakeSize8Id: string;
  cakeSize10Id: string;
  cakeFlavourRedVelvetId: string;
  cakeFlavourChocolateId: string;
  cakeFlavourInactiveId: string;
  cakeFillingCreamCheeseId: string;
  cakeFillingGanacheId: string;
  cakeAddOnCandlesId: string;
  cakeAddOnTopperId: string;
  pastryId: string;
  pastrySize6Id: string;
  pastryVariantBeefId: string;
  pastryVariantChickenId: string;
  inactiveProductId: string;
  inactiveProductSizeId: string;
}

const fx: PricingFixtures = {
  categoryId: "",
  activeZoneId: "",
  inactiveZoneId: "",
  cakeId: "",
  cakeSize8Id: "",
  cakeSize10Id: "",
  cakeFlavourRedVelvetId: "",
  cakeFlavourChocolateId: "",
  cakeFlavourInactiveId: "",
  cakeFillingCreamCheeseId: "",
  cakeFillingGanacheId: "",
  cakeAddOnCandlesId: "",
  cakeAddOnTopperId: "",
  pastryId: "",
  pastrySize6Id: "",
  pastryVariantBeefId: "",
  pastryVariantChickenId: "",
  inactiveProductId: "",
  inactiveProductSizeId: "",
};

describe("POST /api/v1/pricing/preview", () => {
  beforeAll(async () => {
    const [category, activeZone, inactiveZone] = await Promise.all([
      prisma.category.create({
        data: {
          name: `Pricing Fixture Cat ${runId}`,
          slug: `${token}-cat`,
          sortOrder: 950,
        },
      }),
      prisma.deliveryZone.create({
        data: {
          name: `Fixture Active Zone ${token}`,
          fee: 350_000,
          isActive: true,
        },
      }),
      prisma.deliveryZone.create({
        data: {
          name: `Fixture Inactive Zone ${token}`,
          fee: 500_000,
          isActive: false,
        },
      }),
    ]);

    fx.categoryId = category.id;
    fx.activeZoneId = activeZone.id;
    fx.inactiveZoneId = inactiveZone.id;

    // 72-hour cake with FLAVOUR, FILLING (required), ADD_ON (optional)
    const cake = await prisma.product.create({
      data: {
        name: `Fixture Velvet Cake ${token}`,
        slug: `${token}-velvet-cake`,
        description: `Pricing fixture cake (${token})`,
        categoryId: category.id,
        productType: ProductType.CAKE,
        productionLine: ProductionLine.CAKES,
        images: ["/images/placeholder-product.svg"],
        basePrice: 3_500_000,
        leadTimeHours: 72,
        dietaryTags: [],
        allergens: ["wheat", "dairy"],
        isActive: true,
        sizes: {
          create: [
            { name: "8 inch", price: 3_500_000, servings: 16, sortOrder: 1 },
            { name: "10 inch", price: 5_000_000, servings: 24, sortOrder: 2 },
          ],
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
            {
              group: OptionGroup.FLAVOUR,
              name: "Chocolate",
              priceDelta: 200_000,
              sortOrder: 2,
              isDefault: false,
              isActive: true,
            },
            {
              group: OptionGroup.FLAVOUR,
              name: "Matcha",
              priceDelta: 300_000,
              sortOrder: 3,
              isDefault: false,
              isActive: false,
            },
            {
              group: OptionGroup.FILLING,
              name: "Cream Cheese",
              priceDelta: 0,
              sortOrder: 1,
              isDefault: true,
              isActive: true,
            },
            {
              group: OptionGroup.FILLING,
              name: "Chocolate Ganache",
              priceDelta: 250_000,
              sortOrder: 2,
              isDefault: false,
              isActive: true,
            },
            {
              group: OptionGroup.ADD_ON,
              name: "Candles",
              priceDelta: 150_000,
              sortOrder: 1,
              isDefault: false,
              isActive: true,
            },
            {
              group: OptionGroup.ADD_ON,
              name: "Acrylic Topper",
              priceDelta: 300_000,
              sortOrder: 2,
              isDefault: false,
              isActive: true,
            },
          ],
        },
      },
      include: { sizes: true, options: true },
    });

    fx.cakeId = cake.id;
    fx.cakeSize8Id = cake.sizes.find((s) => s.name === "8 inch")!.id;
    fx.cakeSize10Id = cake.sizes.find((s) => s.name === "10 inch")!.id;
    fx.cakeFlavourRedVelvetId = cake.options.find((o) => o.name === "Red Velvet")!.id;
    fx.cakeFlavourChocolateId = cake.options.find((o) => o.name === "Chocolate")!.id;
    fx.cakeFlavourInactiveId = cake.options.find((o) => o.name === "Matcha")!.id;
    fx.cakeFillingCreamCheeseId = cake.options.find((o) => o.name === "Cream Cheese")!.id;
    fx.cakeFillingGanacheId = cake.options.find((o) => o.name === "Chocolate Ganache")!.id;
    fx.cakeAddOnCandlesId = cake.options.find((o) => o.name === "Candles")!.id;
    fx.cakeAddOnTopperId = cake.options.find((o) => o.name === "Acrylic Topper")!.id;

    // 24-hour pastry with VARIANT (required)
    const pastry = await prisma.product.create({
      data: {
        name: `Fixture Meat Pies ${token}`,
        slug: `${token}-meat-pies`,
        description: `Pricing fixture pastry (${token})`,
        categoryId: category.id,
        productType: ProductType.PASTRY,
        productionLine: ProductionLine.HOT_PASTRIES,
        images: ["/images/placeholder-product.svg"],
        basePrice: 900_000,
        leadTimeHours: 24,
        dietaryTags: [],
        allergens: ["wheat"],
        isActive: true,
        sizes: {
          create: [{ name: "Box of 6", price: 900_000, servings: 6, sortOrder: 1 }],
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
            {
              group: OptionGroup.VARIANT,
              name: "Chicken",
              priceDelta: 100_000,
              sortOrder: 2,
              isDefault: false,
              isActive: true,
            },
          ],
        },
      },
      include: { sizes: true, options: true },
    });

    fx.pastryId = pastry.id;
    fx.pastrySize6Id = pastry.sizes[0]!.id;
    fx.pastryVariantBeefId = pastry.options.find((o) => o.name === "Beef")!.id;
    fx.pastryVariantChickenId = pastry.options.find((o) => o.name === "Chicken")!.id;

    // Inactive product
    const inactiveProduct = await prisma.product.create({
      data: {
        name: `Fixture Archived Cake ${token}`,
        slug: `${token}-archived-cake`,
        description: `Inactive fixture product (${token})`,
        categoryId: category.id,
        productType: ProductType.CAKE,
        productionLine: ProductionLine.CAKES,
        images: ["/images/placeholder-product.svg"],
        basePrice: 2_000_000,
        leadTimeHours: 48,
        dietaryTags: [],
        allergens: [],
        isActive: false,
        sizes: {
          create: [{ name: "6 inch", price: 2_000_000, servings: 10, sortOrder: 1 }],
        },
      },
      include: { sizes: true },
    });

    fx.inactiveProductId = inactiveProduct.id;
    fx.inactiveProductSizeId = inactiveProduct.sizes[0]!.id;
  });

  afterAll(async () => {
    const productIds = [fx.cakeId, fx.pastryId, fx.inactiveProductId].filter(Boolean);
    if (productIds.length > 0) {
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    }
    if (fx.categoryId) {
      await prisma.category.deleteMany({ where: { id: fx.categoryId } });
    }
    const zoneIds = [fx.activeZoneId, fx.inactiveZoneId].filter(Boolean);
    if (zoneIds.length > 0) {
      await prisma.deliveryZone.deleteMany({ where: { id: { in: zoneIds } } });
    }
  });

  it("computes integer unitPrice, lineTotal, subtotal, deliveryFee, and total with multiple add-ons and Cache-Control: private, no-store", async () => {
    // Cake: 10 inch (5_000_000) + Chocolate (200_000) + Ganache (250_000) + Candles (150_000) + Topper (300_000)
    //     = 5_900_000 unitPrice * qty 2 = 11_800_000
    // Pastry: Box of 6 (900_000) + Chicken (100_000) = 1_000_000 * qty 3 = 3_000_000
    // Subtotal = 14_800_000, Delivery = 350_000, Total = 15_150_000
    const res = await request(app)
      .post("/api/v1/pricing/preview")
      .set("x-forwarded-for", testIp)
      .send({
        items: [
          {
            productId: fx.cakeId,
            sizeId: fx.cakeSize10Id,
            quantity: 2,
            selections: [
              fx.cakeFlavourChocolateId,
              fx.cakeFillingGanacheId,
              fx.cakeAddOnCandlesId,
              fx.cakeAddOnTopperId,
            ],
            messageOnCake: "  Happy Birthday Ada  ",
          },
          {
            productId: fx.pastryId,
            sizeId: fx.pastrySize6Id,
            quantity: 3,
            selections: [fx.pastryVariantChickenId],
          },
        ],
        fulfilment: Fulfilment.DELIVERY,
        zoneId: fx.activeZoneId,
        expectedTotal: 15_150_000,
      });

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");

    const data = res.body.data;
    expect(data.subtotal).toBe(14_800_000);
    expect(data.deliveryFee).toBe(350_000);
    expect(data.total).toBe(15_150_000);
    expect(data.warnings).toEqual([]);
    expect(Number.isInteger(data.total)).toBe(true);

    expect(data.lines).toHaveLength(2);
    expect(data.lines[0]).toMatchObject({
      index: 0,
      productId: fx.cakeId,
      sizeName: "10 inch",
      quantity: 2,
      unitPrice: 5_900_000,
      lineTotal: 11_800_000,
      productionLine: ProductionLine.CAKES,
      leadTimeHours: 72,
    });
    expect(data.lines[0].resolvedSelections).toEqual([
      {
        optionId: fx.cakeFlavourChocolateId,
        group: OptionGroup.FLAVOUR,
        name: "Chocolate",
        priceDelta: 200_000,
      },
      {
        optionId: fx.cakeFillingGanacheId,
        group: OptionGroup.FILLING,
        name: "Chocolate Ganache",
        priceDelta: 250_000,
      },
      {
        optionId: fx.cakeAddOnCandlesId,
        group: OptionGroup.ADD_ON,
        name: "Candles",
        priceDelta: 150_000,
      },
      {
        optionId: fx.cakeAddOnTopperId,
        group: OptionGroup.ADD_ON,
        name: "Acrylic Topper",
        priceDelta: 300_000,
      },
    ]);

    expect(data.lines[1]).toMatchObject({
      index: 1,
      productId: fx.pastryId,
      sizeName: "Box of 6",
      quantity: 3,
      unitPrice: 1_000_000,
      lineTotal: 3_000_000,
      productionLine: ProductionLine.HOT_PASTRIES,
      leadTimeHours: 24,
    });
  });

  it("applies default options for omitted required groups and includes them in resolvedSelections", async () => {
    const res = await request(app)
      .post("/api/v1/pricing/preview")
      .set("x-forwarded-for", testIp)
      .send({
        items: [
          {
            productId: fx.cakeId,
            sizeId: fx.cakeSize8Id,
            quantity: 1,
            selections: [fx.cakeAddOnCandlesId],
          },
        ],
      });

    expect(res.status).toBe(200);
    const line = res.body.data.lines[0];
    expect(line.unitPrice).toBe(3_650_000); // 3_500_000 + 0 + 0 + 150_000
    expect(line.resolvedSelections).toEqual([
      {
        optionId: fx.cakeFlavourRedVelvetId,
        group: OptionGroup.FLAVOUR,
        name: "Red Velvet",
        priceDelta: 0,
      },
      {
        optionId: fx.cakeFillingCreamCheeseId,
        group: OptionGroup.FILLING,
        name: "Cream Cheese",
        priceDelta: 0,
      },
      {
        optionId: fx.cakeAddOnCandlesId,
        group: OptionGroup.ADD_ON,
        name: "Candles",
        priceDelta: 150_000,
      },
    ]);
  });

  it("rejects two options from the same single-select group (two flavours)", async () => {
    const res = await request(app)
      .post("/api/v1/pricing/preview")
      .set("x-forwarded-for", testIp)
      .send({
        items: [
          {
            productId: fx.cakeId,
            sizeId: fx.cakeSize8Id,
            quantity: 1,
            selections: [fx.cakeFlavourRedVelvetId, fx.cakeFlavourChocolateId],
          },
        ],
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          index: 0,
          reason: expect.stringContaining("FLAVOUR"),
        }),
      ]),
    );
  });

  it("rejects unknown product, wrong-product size, inactive product, and inactive option with line details", async () => {
    const res = await request(app)
      .post("/api/v1/pricing/preview")
      .set("x-forwarded-for", testIp)
      .send({
        items: [
          {
            productId: "nonexistent-product-id",
            sizeId: fx.cakeSize8Id,
            quantity: 1,
            selections: [],
          },
          {
            productId: fx.cakeId,
            sizeId: fx.pastrySize6Id, // wrong product's size
            quantity: 1,
            selections: [],
          },
          {
            productId: fx.inactiveProductId,
            sizeId: fx.inactiveProductSizeId,
            quantity: 1,
            selections: [],
          },
          {
            productId: fx.cakeId,
            sizeId: fx.cakeSize8Id,
            quantity: 1,
            selections: [fx.cakeFlavourInactiveId],
          },
        ],
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    const lineIssues = res.body.error.details.lines as Array<{
      index: number;
      reason: string;
    }>;
    expect(lineIssues.map((l) => l.index)).toEqual([0, 1, 2, 3]);
    expect(lineIssues[0]!.reason).toMatch(/not found/i);
    expect(lineIssues[1]!.reason).toMatch(/size/i);
    expect(lineIssues[2]!.reason).toMatch(/inactive/i);
    expect(lineIssues[3]!.reason).toMatch(/inactive/i);
  });

  it("rejects messageOnCake on a non-cake product and when trimmed length exceeds 40 characters", async () => {
    const nonCakeRes = await request(app)
      .post("/api/v1/pricing/preview")
      .set("x-forwarded-for", testIp)
      .send({
        items: [
          {
            productId: fx.pastryId,
            sizeId: fx.pastrySize6Id,
            quantity: 1,
            selections: [],
            messageOnCake: "Happy Birthday",
          },
        ],
      });

    expect(nonCakeRes.status).toBe(400);
    expect(nonCakeRes.body.error.code).toBe("VALIDATION_ERROR");
    expect(nonCakeRes.body.error.details.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          index: 0,
          reason: expect.stringContaining("CAKE"),
        }),
      ]),
    );

    const tooLongRes = await request(app)
      .post("/api/v1/pricing/preview")
      .set("x-forwarded-for", testIp)
      .send({
        items: [
          {
            productId: fx.cakeId,
            sizeId: fx.cakeSize8Id,
            quantity: 1,
            selections: [],
            messageOnCake: "A".repeat(41),
          },
        ],
      });

    expect(tooLongRes.status).toBe(400);
    expect(tooLongRes.body.error.code).toBe("VALIDATION_ERROR");
    expect(tooLongRes.body.error.details.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          index: 0,
          reason: expect.stringContaining("40"),
        }),
      ]),
    );

    // Exactly 40 chars after trimming is allowed
    const exact40Res = await request(app)
      .post("/api/v1/pricing/preview")
      .set("x-forwarded-for", testIp)
      .send({
        items: [
          {
            productId: fx.cakeId,
            sizeId: fx.cakeSize8Id,
            quantity: 1,
            selections: [],
            messageOnCake: `  ${"A".repeat(40)}  `,
          },
        ],
      });
    expect(exact40Res.status).toBe(200);
  });

  it("handles PICKUP with zero delivery fee and rejects DELIVERY with missing or inactive zone", async () => {
    const pickupRes = await request(app)
      .post("/api/v1/pricing/preview")
      .set("x-forwarded-for", testIp)
      .send({
        items: [
          {
            productId: fx.cakeId,
            sizeId: fx.cakeSize8Id,
            quantity: 1,
            selections: [],
          },
        ],
        fulfilment: Fulfilment.PICKUP,
        zoneId: fx.activeZoneId,
      });

    expect(pickupRes.status).toBe(200);
    expect(pickupRes.body.data.deliveryFee).toBe(0);
    expect(pickupRes.body.data.total).toBe(3_500_000);

    const missingZoneRes = await request(app)
      .post("/api/v1/pricing/preview")
      .set("x-forwarded-for", testIp)
      .send({
        items: [
          {
            productId: fx.cakeId,
            sizeId: fx.cakeSize8Id,
            quantity: 1,
            selections: [],
          },
        ],
        fulfilment: Fulfilment.DELIVERY,
      });

    expect(missingZoneRes.status).toBe(400);
    expect(missingZoneRes.body.error.code).toBe("VALIDATION_ERROR");

    const inactiveZoneRes = await request(app)
      .post("/api/v1/pricing/preview")
      .set("x-forwarded-for", testIp)
      .send({
        items: [
          {
            productId: fx.cakeId,
            sizeId: fx.cakeSize8Id,
            quantity: 1,
            selections: [],
          },
        ],
        fulfilment: Fulfilment.DELIVERY,
        zoneId: fx.inactiveZoneId,
      });

    expect(inactiveZoneRes.status).toBe(400);
    expect(inactiveZoneRes.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 200 with PRICE_CHANGED warning when expectedTotal differs from computed total", async () => {
    const res = await request(app)
      .post("/api/v1/pricing/preview")
      .set("x-forwarded-for", testIp)
      .send({
        items: [
          {
            productId: fx.cakeId,
            sizeId: fx.cakeSize8Id,
            quantity: 1,
            selections: [],
          },
        ],
        fulfilment: Fulfilment.DELIVERY,
        zoneId: fx.activeZoneId,
        expectedTotal: 1_000_000,
      });

    expect(res.status).toBe(200);
    expect(res.body.data.total).toBe(3_850_000);
    expect(res.body.data.warnings).toEqual([
      expect.objectContaining({
        code: "PRICE_CHANGED",
        newTotal: 3_850_000,
      }),
    ]);
  });

  it("computes earliestSlotStart per line for 24h and 72h products and uses the latest overall (injected clock)", async () => {
    // 2027-01-05 11:30 Africa/Lagos (10:30 UTC)
    // +24h -> 2027-01-06 11:30 WAT -> rounds up to 2027-01-06 AFTERNOON (13:00 WAT = 12:00 UTC)
    // +72h -> 2027-01-08 11:30 WAT -> rounds up to 2027-01-08 AFTERNOON (13:00 WAT = 12:00 UTC)
    const fixedNow = new Date("2027-01-05T10:30:00.000Z");

    const result = await previewPricing(
      {
        items: [
          {
            productId: fx.pastryId, // 24h
            sizeId: fx.pastrySize6Id,
            quantity: 1,
            selections: [],
          },
          {
            productId: fx.cakeId, // 72h
            sizeId: fx.cakeSize8Id,
            quantity: 1,
            selections: [],
          },
        ],
      },
      fixedNow,
    );

    expect(result.lines[0]!.leadTimeHours).toBe(24);
    expect(result.lines[0]!.earliestSlotStart).toBe("2027-01-06T12:00:00.000Z");

    expect(result.lines[1]!.leadTimeHours).toBe(72);
    expect(result.lines[1]!.earliestSlotStart).toBe("2027-01-08T12:00:00.000Z");

    // Overall is the latest of all lines
    expect(result.earliestSlotStart).toBe("2027-01-08T12:00:00.000Z");
  });
});
