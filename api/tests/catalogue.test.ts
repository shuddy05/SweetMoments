import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  Fulfilment,
  OptionGroup,
  ProductionLine,
  ProductType,
  TimeWindow,
} from "../src/generated/prisma/client.js";
import { CATALOGUE_CACHE_CONTROL } from "../src/lib/http-cache.js";
import { prisma } from "../src/lib/prisma.js";

const runId = crypto.randomBytes(4).toString("hex");
const token = `catfix${runId}`;
const catCakeSlug = `${token}-cakes`;
const catPastrySlug = `${token}-pastries`;
const catChilledSlug = `${token}-chilled`;

const app = createApp();
const testIp = `2001:db8:ca7a:${runId.slice(0, 4)}::1`;

interface FixtureIds {
  catCakeId: string;
  catPastryId: string;
  catChilledId: string;
  prodAlphaId: string;
  prodBetaId: string;
  prodGammaId: string;
  prodDeltaId: string;
  prodInactiveId: string;
  orderIds: string[];
}

const ids: FixtureIds = {
  catCakeId: "",
  catPastryId: "",
  catChilledId: "",
  prodAlphaId: "",
  prodBetaId: "",
  prodGammaId: "",
  prodDeltaId: "",
  prodInactiveId: "",
  orderIds: [],
};

describe("Public catalogue API", () => {
  beforeAll(async () => {
    const [catCake, catPastry, catChilled] = await Promise.all([
      prisma.category.create({
        data: { name: `Fixture Cakes ${runId}`, slug: catCakeSlug, sortOrder: 901 },
      }),
      prisma.category.create({
        data: { name: `Fixture Pastries ${runId}`, slug: catPastrySlug, sortOrder: 902 },
      }),
      prisma.category.create({
        data: { name: `Fixture Chilled ${runId}`, slug: catChilledSlug, sortOrder: 903 },
      }),
    ]);

    ids.catCakeId = catCake.id;
    ids.catPastryId = catPastry.id;
    ids.catChilledId = catChilled.id;

    const t0 = new Date("2025-01-01T10:00:00.000Z");
    const t1 = new Date("2025-01-02T10:00:00.000Z");
    const t2 = new Date("2025-01-03T10:00:00.000Z");
    const t3 = new Date("2025-01-04T10:00:00.000Z");

    // Alpha: CAKE, basePrice 2_500_000, eggless + vegan, flavour Red Velvet + inactive Matcha
    const prodAlpha = await prisma.product.create({
      data: {
        name: `Alpha Velvet Cake ${token}`,
        slug: `${token}-alpha-cake`,
        description: `Moist celebration sponge with crimson crumb (${token})`,
        categoryId: catCake.id,
        productType: ProductType.CAKE,
        productionLine: ProductionLine.CAKES,
        images: ["/images/alpha-1.svg", "/images/alpha-2.svg"],
        basePrice: 2_500_000,
        leadTimeHours: 48,
        dietaryTags: ["eggless", "vegan"],
        allergens: ["wheat", "soy"],
        isActive: true,
        createdAt: t0,
        sizes: {
          create: [
            { name: "10 inch", price: 5_000_000, servings: 24, sortOrder: 3 },
            { name: "6 inch", price: 2_500_000, servings: 10, sortOrder: 1 },
            { name: "8 inch", price: 3_800_000, servings: 16, sortOrder: 2 },
          ],
        },
        options: {
          create: [
            { group: OptionGroup.FLAVOUR, name: "Chocolate", priceDelta: 0, sortOrder: 3, isDefault: false, isActive: true },
            { group: OptionGroup.FLAVOUR, name: "Red Velvet", priceDelta: 0, sortOrder: 1, isDefault: true, isActive: true },
            { group: OptionGroup.FLAVOUR, name: "Vanilla", priceDelta: 50_000, sortOrder: 2, isDefault: false, isActive: true },
            { group: OptionGroup.FLAVOUR, name: "Matcha", priceDelta: 200_000, sortOrder: 4, isDefault: false, isActive: false },
            { group: OptionGroup.ADD_ON, name: "Candles", priceDelta: 150_000, sortOrder: 1, isDefault: false, isActive: true },
          ],
        },
      },
    });
    ids.prodAlphaId = prodAlpha.id;

    // Beta: CAKE, basePrice 4_000_000, eggless only, flavour Vanilla
    const prodBeta = await prisma.product.create({
      data: {
        name: `Beta Tiered Cake ${token}`,
        slug: `${token}-beta-cake`,
        description: `Festive saffron glaze specialty (${token})`,
        categoryId: catCake.id,
        productType: ProductType.CAKE,
        productionLine: ProductionLine.CAKES,
        images: ["/images/beta-1.svg"],
        basePrice: 4_000_000,
        leadTimeHours: 72,
        dietaryTags: ["eggless"],
        allergens: ["wheat", "dairy"],
        isActive: true,
        createdAt: t2,
        sizes: {
          create: [{ name: "8 inch", price: 4_000_000, servings: 18, sortOrder: 1 }],
        },
        options: {
          create: [
            { group: OptionGroup.FLAVOUR, name: "Vanilla", priceDelta: 0, sortOrder: 1, isDefault: true, isActive: true },
          ],
        },
      },
    });
    ids.prodBetaId = prodBeta.id;

    // Gamma: PASTRY, basePrice 900_000, eggless + vegan
    const prodGamma = await prisma.product.create({
      data: {
        name: `Gamma Samosa Box ${token}`,
        slug: `${token}-gamma-pastry`,
        description: `Crisp spiced vegetable triangles (${token})`,
        categoryId: catPastry.id,
        productType: ProductType.PASTRY,
        productionLine: ProductionLine.HOT_PASTRIES,
        images: ["/images/gamma-1.svg"],
        basePrice: 900_000,
        leadTimeHours: 24,
        dietaryTags: ["eggless", "vegan"],
        allergens: ["wheat"],
        isActive: true,
        createdAt: t3,
        sizes: {
          create: [{ name: "Box of 6", price: 900_000, servings: 6, sortOrder: 1 }],
        },
        options: {
          create: [
            { group: OptionGroup.VARIANT, name: "Vegetarian", priceDelta: 0, sortOrder: 1, isDefault: true, isActive: true },
          ],
        },
      },
    });
    ids.prodGammaId = prodGamma.id;

    // Delta: CHILLED, basePrice 200_000, sugar-free, flavour Lemon
    const prodDelta = await prisma.product.create({
      data: {
        name: `Delta Greek Yoghurt ${token}`,
        slug: `${token}-delta-chilled`,
        description: `Chilled unsweetened yoghurt cup (${token})`,
        categoryId: catChilled.id,
        productType: ProductType.CHILLED,
        productionLine: ProductionLine.CHILLED,
        images: ["/images/delta-1.svg"],
        basePrice: 200_000,
        leadTimeHours: 24,
        dietaryTags: ["sugar-free"],
        allergens: ["dairy"],
        isActive: true,
        createdAt: t1,
        sizes: {
          create: [{ name: "250 ml", price: 200_000, servings: 1, sortOrder: 1 }],
        },
        options: {
          create: [
            { group: OptionGroup.FLAVOUR, name: "Lemon", priceDelta: 0, sortOrder: 1, isDefault: true, isActive: true },
          ],
        },
      },
    });
    ids.prodDeltaId = prodDelta.id;

    // Inactive product: must never appear in lists, facets, or detail
    const prodInactive = await prisma.product.create({
      data: {
        name: `Zeta Archived Cake ${token}`,
        slug: `${token}-inactive-cake`,
        description: `Hidden inactive product (${token})`,
        categoryId: catCake.id,
        productType: ProductType.CAKE,
        productionLine: ProductionLine.CAKES,
        images: ["/images/inactive.svg"],
        basePrice: 1_000_000,
        leadTimeHours: 48,
        dietaryTags: ["eggless", "vegan", "sugar-free"],
        allergens: [],
        isActive: false,
        createdAt: t3,
      },
    });
    ids.prodInactiveId = prodInactive.id;
  });

  afterAll(async () => {
    if (ids.orderIds.length > 0) {
      await prisma.order.deleteMany({
        where: { id: { in: ids.orderIds } },
      });
    }
    await prisma.product.deleteMany({
      where: { slug: { startsWith: `${token}-` } },
    });
    await prisma.category.deleteMany({
      where: { slug: { startsWith: `${token}-` } },
    });
    await prisma.$disconnect();
  });

  it("lists categories and active delivery zones with CDN cache headers and ETag 304", async () => {
    const catRes = await request(app)
      .get("/api/v1/categories")
      .set("x-forwarded-for", testIp);

    expect(catRes.status).toBe(200);
    expect(catRes.headers["cache-control"]).toBe(CATALOGUE_CACHE_CONTROL);
    expect(catRes.headers.etag).toBeTruthy();
    const slugs = (catRes.body.data as Array<{ slug: string }>).map((c) => c.slug);
    expect(slugs).toContain(catCakeSlug);
    expect(slugs).toContain(catPastrySlug);

    const cat304 = await request(app)
      .get("/api/v1/categories")
      .set("x-forwarded-for", testIp)
      .set("If-None-Match", catRes.headers.etag as string);
    expect(cat304.status).toBe(304);
    expect(cat304.text).toBe("");

    const zoneRes = await request(app)
      .get("/api/v1/delivery-zones")
      .set("x-forwarded-for", testIp);
    expect(zoneRes.status).toBe(200);
    expect(zoneRes.headers["cache-control"]).toBe(CATALOGUE_CACHE_CONTROL);
    expect(zoneRes.headers.etag).toBeTruthy();
    expect(Array.isArray(zoneRes.body.data)).toBe(true);
  });

  it("filters by category, type, dietary AND, flavour (case-insensitive), price range, and q", async () => {
    // Search q matching all 4 active fixtures (excluding the inactive one)
    const allRes = await request(app)
      .get("/api/v1/products")
      .query({ q: token })
      .set("x-forwarded-for", testIp);
    expect(allRes.status).toBe(200);
    expect(allRes.body.meta.total).toBe(4);
    const allSlugs = (allRes.body.data as Array<{ slug: string }>).map((p) => p.slug);
    expect(allSlugs).not.toContain(`${token}-inactive-cake`);

    // Category filter
    const catRes = await request(app)
      .get("/api/v1/products")
      .query({ q: token, category: catPastrySlug })
      .set("x-forwarded-for", testIp);
    expect(catRes.status).toBe(200);
    expect(catRes.body.data).toHaveLength(1);
    expect(catRes.body.data[0].slug).toBe(`${token}-gamma-pastry`);

    // Type filter
    const typeRes = await request(app)
      .get("/api/v1/products")
      .query({ q: token, type: ProductType.CAKE })
      .set("x-forwarded-for", testIp);
    expect(typeRes.status).toBe(200);
    expect(typeRes.body.meta.total).toBe(2);

    // Dietary AND: single tag `eggless` matches Alpha, Beta, Gamma (3)
    const egglessRes = await request(app)
      .get("/api/v1/products")
      .query({ q: token, dietary: "eggless" })
      .set("x-forwarded-for", testIp);
    expect(egglessRes.status).toBe(200);
    expect(egglessRes.body.meta.total).toBe(3);

    // Dietary AND: repeatable `?dietary=eggless&dietary=vegan` matches only Alpha & Gamma (2)
    const bothRes = await request(app)
      .get(`/api/v1/products?q=${token}&dietary=eggless&dietary=vegan`)
      .set("x-forwarded-for", testIp);
    expect(bothRes.status).toBe(200);
    expect(bothRes.body.meta.total).toBe(2);
    const bothSlugs = (bothRes.body.data as Array<{ slug: string }>).map((p) => p.slug);
    expect(bothSlugs.sort()).toEqual(
      [`${token}-alpha-cake`, `${token}-gamma-pastry`].sort(),
    );

    // Flavour filter (case-insensitive, active only)
    const flavourRes = await request(app)
      .get("/api/v1/products")
      .query({ q: token, flavour: "red velvet" })
      .set("x-forwarded-for", testIp);
    expect(flavourRes.status).toBe(200);
    expect(flavourRes.body.data).toHaveLength(1);
    expect(flavourRes.body.data[0].slug).toBe(`${token}-alpha-cake`);

    // Inactive flavour option `Matcha` must not match
    const inactiveFlavourRes = await request(app)
      .get("/api/v1/products")
      .query({ q: token, flavour: "matcha" })
      .set("x-forwarded-for", testIp);
    expect(inactiveFlavourRes.status).toBe(200);
    expect(inactiveFlavourRes.body.data).toHaveLength(0);

    // Price range filter (basePrice in kobo)
    const priceRes = await request(app)
      .get("/api/v1/products")
      .query({ q: token, minPrice: "800000", maxPrice: "3000000" })
      .set("x-forwarded-for", testIp);
    expect(priceRes.status).toBe(200);
    const priceSlugs = (priceRes.body.data as Array<{ slug: string }>).map((p) => p.slug);
    expect(priceSlugs.sort()).toEqual(
      [`${token}-alpha-cake`, `${token}-gamma-pastry`].sort(),
    );

    // Description search `q`
    const descRes = await request(app)
      .get("/api/v1/products")
      .query({ q: `saffron glaze specialty (${token})` })
      .set("x-forwarded-for", testIp);
    expect(descRes.status).toBe(200);
    expect(descRes.body.data).toHaveLength(1);
    expect(descRes.body.data[0].slug).toBe(`${token}-beta-cake`);
  });

  it("sorts by newest, price_asc, price_desc, and popular (alphabetical fallback and order-count ordering)", async () => {
    // 1. popular with 0 orders falls back cleanly to alphabetical by name
    const popFallback = await request(app)
      .get("/api/v1/products")
      .query({ q: token, sort: "popular" })
      .set("x-forwarded-for", testIp);
    expect(popFallback.status).toBe(200);
    expect((popFallback.body.data as Array<{ slug: string }>).map((p) => p.slug)).toEqual([
      `${token}-alpha-cake`,
      `${token}-beta-cake`,
      `${token}-delta-chilled`,
      `${token}-gamma-pastry`,
    ]);

    // 2. newest (t3 Gamma, t2 Beta, t1 Delta, t0 Alpha)
    const newest = await request(app)
      .get("/api/v1/products")
      .query({ q: token, sort: "newest" })
      .set("x-forwarded-for", testIp);
    expect((newest.body.data as Array<{ slug: string }>).map((p) => p.slug)).toEqual([
      `${token}-gamma-pastry`,
      `${token}-beta-cake`,
      `${token}-delta-chilled`,
      `${token}-alpha-cake`,
    ]);

    // 3. price_asc
    const priceAsc = await request(app)
      .get("/api/v1/products")
      .query({ q: token, sort: "price_asc" })
      .set("x-forwarded-for", testIp);
    expect((priceAsc.body.data as Array<{ slug: string }>).map((p) => p.slug)).toEqual([
      `${token}-delta-chilled`,
      `${token}-gamma-pastry`,
      `${token}-alpha-cake`,
      `${token}-beta-cake`,
    ]);

    // 4. price_desc
    const priceDesc = await request(app)
      .get("/api/v1/products")
      .query({ q: token, sort: "price_desc" })
      .set("x-forwarded-for", testIp);
    expect((priceDesc.body.data as Array<{ slug: string }>).map((p) => p.slug)).toEqual([
      `${token}-beta-cake`,
      `${token}-alpha-cake`,
      `${token}-gamma-pastry`,
      `${token}-delta-chilled`,
    ]);

    // 5. popular with order items pushes Gamma to the top
    const order = await prisma.order.create({
      data: {
        orderNumber: `SM-TEST-${runId}-1`,
        contactName: "Popular Test",
        contactEmail: `${token}@sweetmoments.test`,
        contactPhone: "+2348011111111",
        fulfilment: Fulfilment.PICKUP,
        slotDate: new Date("2026-06-01T00:00:00.000Z"),
        slotWindow: TimeWindow.MORNING,
        subtotal: 1_800_000,
        deliveryFee: 0,
        total: 1_800_000,
        items: {
          create: [
            {
              productId: ids.prodGammaId,
              productName: "Gamma Samosa Box",
              sizeName: "Box of 6",
              unitPrice: 900_000,
              quantity: 1,
              selections: [],
            },
            {
              productId: ids.prodGammaId,
              productName: "Gamma Samosa Box",
              sizeName: "Box of 6",
              unitPrice: 900_000,
              quantity: 1,
              selections: [],
            },
          ],
        },
      },
    });
    ids.orderIds.push(order.id);

    const popOrdered = await request(app)
      .get("/api/v1/products")
      .query({ q: token, sort: "popular" })
      .set("x-forwarded-for", testIp);
    expect(popOrdered.status).toBe(200);
    expect(popOrdered.body.data[0].slug).toBe(`${token}-gamma-pastry`);
  });

  it("paginates with default pageSize 12, custom page, and caps pageSize at 48", async () => {
    const defaultRes = await request(app)
      .get("/api/v1/products")
      .query({ q: token })
      .set("x-forwarded-for", testIp);
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.body.meta).toEqual({ page: 1, pageSize: 12, total: 4 });

    const page2Res = await request(app)
      .get("/api/v1/products")
      .query({ q: token, sort: "price_asc", page: "2", pageSize: "2" })
      .set("x-forwarded-for", testIp);
    expect(page2Res.status).toBe(200);
    expect(page2Res.body.meta).toEqual({ page: 2, pageSize: 2, total: 4 });
    expect((page2Res.body.data as Array<{ slug: string }>).map((p) => p.slug)).toEqual([
      `${token}-alpha-cake`,
      `${token}-beta-cake`,
    ]);

    const cappedRes = await request(app)
      .get("/api/v1/products")
      .query({ q: token, pageSize: "99" })
      .set("x-forwarded-for", testIp);
    expect(cappedRes.status).toBe(200);
    expect(cappedRes.body.meta.pageSize).toBe(48);
  });

  it("rejects unknown query parameters and invalid price bounds with VALIDATION_ERROR", async () => {
    const unknownRes = await request(app)
      .get("/api/v1/products")
      .query({ q: token, unknownParam: "1" })
      .set("x-forwarded-for", testIp);
    expect(unknownRes.status).toBe(400);
    expect(unknownRes.body.error.code).toBe("VALIDATION_ERROR");

    const badPriceRes = await request(app)
      .get("/api/v1/products")
      .query({ minPrice: "500000", maxPrice: "100000" })
      .set("x-forwarded-for", testIp);
    expect(badPriceRes.status).toBe(400);
    expect(badPriceRes.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("computes facet counts excluding each facet's own dimension while applying other filters", async () => {
    // Filter by q + category=catCakeSlug + dietary=eggless
    // - Results: Alpha & Beta (2 cakes)
    // - categories facet (excludes `category`, keeps q + dietary=eggless): catCakeSlug=2, catPastrySlug=1 (Gamma)
    // - dietary facet (excludes `dietary`, keeps q + category=catCakeSlug): eggless=2, vegan=1 (Alpha)
    // - types facet (excludes `type`, keeps q + category=catCakeSlug + dietary=eggless): CAKE=2
    const res = await request(app)
      .get("/api/v1/products")
      .query({ q: token, category: catCakeSlug, dietary: "eggless" })
      .set("x-forwarded-for", testIp);

    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(2);
    expect(res.body.facets.categories).toEqual([
      { slug: catCakeSlug, count: 2 },
      { slug: catPastrySlug, count: 1 },
    ]);
    expect(res.body.facets.dietary).toEqual([
      { tag: "eggless", count: 2 },
      { tag: "vegan", count: 1 },
    ]);
    expect(res.body.facets.types).toEqual([{ type: ProductType.CAKE, count: 2 }]);

    // Filter by q + type=PASTRY + dietary=vegan -> types facet excludes `type` so both CAKE (Alpha) and PASTRY (Gamma) appear
    const resTypes = await request(app)
      .get("/api/v1/products")
      .query({ q: token, type: ProductType.PASTRY, dietary: "vegan" })
      .set("x-forwarded-for", testIp);
    expect(resTypes.status).toBe(200);
    expect(resTypes.body.meta.total).toBe(1);
    expect(resTypes.body.facets.types).toEqual([
      { type: ProductType.CAKE, count: 1 },
      { type: ProductType.PASTRY, count: 1 },
    ]);
  });

  it("returns product detail with ordered sizes, grouped active options, ETag 304, and 404 for inactive products", async () => {
    const detailRes = await request(app)
      .get(`/api/v1/products/${token}-alpha-cake`)
      .set("x-forwarded-for", testIp);

    expect(detailRes.status).toBe(200);
    expect(detailRes.headers["cache-control"]).toBe(CATALOGUE_CACHE_CONTROL);
    expect(detailRes.headers.etag).toBeTruthy();

    const detail = detailRes.body.data;
    expect(detail.slug).toBe(`${token}-alpha-cake`);
    expect(detail.categorySlug).toBe(catCakeSlug);
    expect(detail.image).toBe("/images/alpha-1.svg");
    expect(detail.images).toEqual(["/images/alpha-1.svg", "/images/alpha-2.svg"]);
    expect(detail.allergens).toEqual(["wheat", "soy"]);
    expect(detail.productionLine).toBe(ProductionLine.CAKES);
    expect(detail.sizes.map((s: { name: string }) => s.name)).toEqual([
      "6 inch",
      "8 inch",
      "10 inch",
    ]);
    expect(
      detail.options.FLAVOUR.map(
        (o: { name: string; priceDelta: number; isDefault: boolean; sortOrder: number }) => ({
          name: o.name,
          priceDelta: o.priceDelta,
          isDefault: o.isDefault,
          sortOrder: o.sortOrder,
        }),
      ),
    ).toEqual([
      { name: "Red Velvet", priceDelta: 0, isDefault: true, sortOrder: 1 },
      { name: "Vanilla", priceDelta: 50_000, isDefault: false, sortOrder: 2 },
      { name: "Chocolate", priceDelta: 0, isDefault: false, sortOrder: 3 },
    ]);
    expect(
      detail.options.ADD_ON.map(
        (o: { name: string; isDefault: boolean; sortOrder: number }) => ({
          name: o.name,
          isDefault: o.isDefault,
          sortOrder: o.sortOrder,
        }),
      ),
    ).toEqual([{ name: "Candles", isDefault: false, sortOrder: 1 }]);

    // Matching If-None-Match returns 304 with no body
    const notModified = await request(app)
      .get(`/api/v1/products/${token}-alpha-cake`)
      .set("x-forwarded-for", testIp)
      .set("If-None-Match", detailRes.headers.etag as string);
    expect(notModified.status).toBe(304);
    expect(notModified.text).toBe("");

    // Inactive product returns 404
    const inactiveRes = await request(app)
      .get(`/api/v1/products/${token}-inactive-cake`)
      .set("x-forwarded-for", testIp);
    expect(inactiveRes.status).toBe(404);
    expect(inactiveRes.body.error.code).toBe("NOT_FOUND");
  });

  it("supports If-None-Match 304 on GET /products list endpoint", async () => {
    const first = await request(app)
      .get("/api/v1/products")
      .query({ q: token })
      .set("x-forwarded-for", testIp);
    expect(first.status).toBe(200);
    expect(first.headers["cache-control"]).toBe(CATALOGUE_CACHE_CONTROL);
    expect(first.headers.etag).toBeTruthy();

    const second = await request(app)
      .get("/api/v1/products")
      .query({ q: token })
      .set("x-forwarded-for", testIp)
      .set("If-None-Match", first.headers.etag as string);
    expect(second.status).toBe(304);
    expect(second.text).toBe("");
  });

  it("audits every active product in the database for valid option defaults and non-negative priceDelta", async () => {
    const requiredGroups = new Set<OptionGroup>([
      OptionGroup.FLAVOUR,
      OptionGroup.FILLING,
      OptionGroup.FROSTING,
      OptionGroup.VARIANT,
    ]);

    const activeProducts = await prisma.product.findMany({
      where: { isActive: true },
      select: {
        slug: true,
        options: {
          where: { isActive: true },
          select: {
            group: true,
            name: true,
            priceDelta: true,
            isDefault: true,
            sortOrder: true,
          },
        },
      },
    });

    expect(activeProducts.length).toBeGreaterThanOrEqual(24);

    for (const product of activeProducts) {
      const byGroup = new Map<OptionGroup, typeof product.options>();
      for (const option of product.options) {
        expect(
          option.priceDelta,
          `${product.slug} (${option.group}:${option.name}) has negative priceDelta`,
        ).toBeGreaterThanOrEqual(0);

        const list = byGroup.get(option.group) ?? [];
        list.push(option);
        byGroup.set(option.group, list);
      }

      for (const [group, options] of byGroup.entries()) {
        const defaults = options.filter((o) => o.isDefault);

        if (requiredGroups.has(group)) {
          expect(
            defaults,
            `${product.slug} group ${group} must have exactly one default`,
          ).toHaveLength(1);
          expect(
            defaults[0]?.priceDelta,
            `${product.slug} group ${group} default must have priceDelta 0`,
          ).toBe(0);
        } else if (group === OptionGroup.ADD_ON) {
          expect(
            defaults,
            `${product.slug} ADD_ON must not have any default`,
          ).toHaveLength(0);
        }
      }
    }

    const redVelvetRes = await request(app)
      .get("/api/v1/products/classic-red-velvet-celebration-cake")
      .set("x-forwarded-for", testIp);
    expect(redVelvetRes.status).toBe(200);
    expect(redVelvetRes.body.data.options.FLAVOUR[0]).toMatchObject({
      name: "Red Velvet",
      priceDelta: 0,
      isDefault: true,
      sortOrder: 1,
    });
  });
});
