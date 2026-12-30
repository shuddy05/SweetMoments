import { z } from "zod";
import {
  OptionGroup,
  Prisma,
  ProductType,
  type ProductionLine,
} from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";

export const DEFAULT_PAGE_SIZE = 12;
export const MAX_PAGE_SIZE = 48;

const nonNegativeIntParam = z
  .string()
  .regex(/^\d+$/, "Must be a non-negative integer")
  .transform((value) => Number.parseInt(value, 10));

const positiveIntParam = z
  .string()
  .regex(/^[1-9]\d*$/, "Must be a positive integer")
  .transform((value) => Number.parseInt(value, 10));

const dietaryParam = z.preprocess((value) => {
  if (value === undefined) {
    return undefined;
  }
  const rawList = Array.isArray(value) ? value : [value];
  const normalized: string[] = [];
  for (const item of rawList) {
    if (typeof item !== "string") {
      return value;
    }
    const trimmed = item.trim().toLowerCase();
    if (trimmed.length === 0) {
      return [""];
    }
    normalized.push(trimmed);
  }
  return Array.from(new Set(normalized));
}, z.array(z.string().min(1, "Dietary tag cannot be empty").max(40)).optional());

export const productListQuerySchema = z
  .object({
    category: z.string().trim().min(1).max(100).optional(),
    type: z.nativeEnum(ProductType).optional(),
    dietary: dietaryParam,
    flavour: z.string().trim().min(1).max(100).optional(),
    minPrice: nonNegativeIntParam.optional(),
    maxPrice: nonNegativeIntParam.optional(),
    q: z.string().trim().min(1).max(100).optional(),
    sort: z
      .enum(["popular", "newest", "price_asc", "price_desc"])
      .default("popular"),
    page: positiveIntParam.default(1),
    pageSize: positiveIntParam
      .transform((value) => Math.min(value, MAX_PAGE_SIZE))
      .default(DEFAULT_PAGE_SIZE),
  })
  .strict()
  .refine(
    (data) =>
      data.minPrice === undefined ||
      data.maxPrice === undefined ||
      data.minPrice <= data.maxPrice,
    {
      message: "minPrice cannot be greater than maxPrice",
      path: ["minPrice"],
    },
  );

export type ProductListQuery = z.infer<typeof productListQuerySchema>;

export interface ProductListItem {
  id: string;
  name: string;
  slug: string;
  categorySlug: string;
  productType: ProductType;
  image: string | null;
  basePrice: number;
  dietaryTags: string[];
  leadTimeHours: number;
}

export interface ProductFacets {
  categories: Array<{ slug: string; count: number }>;
  dietary: Array<{ tag: string; count: number }>;
  types: Array<{ type: ProductType; count: number }>;
}

export interface ProductDetail extends ProductListItem {
  description: string;
  images: string[];
  allergens: string[];
  productionLine: ProductionLine;
  sizes: Array<{
    id: string;
    name: string;
    price: number;
    servings: number | null;
    sortOrder: number;
  }>;
  options: Partial<
    Record<
      OptionGroup,
      Array<{
        id: string;
        name: string;
        priceDelta: number;
        isDefault: boolean;
        sortOrder: number;
      }>
    >
  >;
}

type FacetDimension = "category" | "dietary" | "type";

function escapeLikePattern(term: string): string {
  return term.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

function buildPrismaWhere(filters: ProductListQuery): Prisma.ProductWhereInput {
  const where: Prisma.ProductWhereInput = {
    isActive: true,
  };

  if (filters.category) {
    where.category = { slug: filters.category };
  }

  if (filters.type) {
    where.productType = filters.type;
  }

  if (filters.dietary && filters.dietary.length > 0) {
    where.dietaryTags = { hasEvery: filters.dietary };
  }

  if (filters.flavour) {
    where.options = {
      some: {
        group: OptionGroup.FLAVOUR,
        isActive: true,
        name: { equals: filters.flavour, mode: "insensitive" },
      },
    };
  }

  if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
    where.basePrice = {
      ...(filters.minPrice !== undefined ? { gte: filters.minPrice } : {}),
      ...(filters.maxPrice !== undefined ? { lte: filters.maxPrice } : {}),
    };
  }

  if (filters.q) {
    where.OR = [
      { name: { contains: filters.q, mode: "insensitive" } },
      { description: { contains: filters.q, mode: "insensitive" } },
    ];
  }

  return where;
}

function buildOrderBy(
  sort: ProductListQuery["sort"],
): Prisma.ProductOrderByWithRelationInput[] {
  switch (sort) {
    case "newest":
      return [{ createdAt: "desc" }, { name: "asc" }];
    case "price_asc":
      return [{ basePrice: "asc" }, { name: "asc" }];
    case "price_desc":
      return [{ basePrice: "desc" }, { name: "asc" }];
    case "popular":
    default:
      return [{ orderItems: { _count: "desc" } }, { name: "asc" }];
  }
}

/**
 * Builds a parameterised SQL WHERE clause for facet queries.
 * Each facet excludes its own filter dimension so the filter UI shows all
 * reachable options under the remaining active filters.
 */
function buildFacetWhereSql(
  filters: ProductListQuery,
  exclude: FacetDimension,
): Prisma.Sql {
  const conditions: Prisma.Sql[] = [Prisma.sql`p."isActive" = true`];

  if (exclude !== "category" && filters.category) {
    conditions.push(Prisma.sql`c."slug" = ${filters.category}`);
  }

  if (exclude !== "type" && filters.type) {
    conditions.push(
      Prisma.sql`p."productType" = ${filters.type}::"ProductType"`,
    );
  }

  if (exclude !== "dietary" && filters.dietary && filters.dietary.length > 0) {
    conditions.push(
      Prisma.sql`p."dietaryTags" @> ${filters.dietary}::text[]`,
    );
  }

  if (filters.flavour) {
    conditions.push(Prisma.sql`
      EXISTS (
        SELECT 1
        FROM "ProductOption" po
        WHERE po."productId" = p."id"
          AND po."group" = 'FLAVOUR'::"OptionGroup"
          AND po."isActive" = true
          AND LOWER(po."name") = LOWER(${filters.flavour})
      )
    `);
  }

  if (filters.minPrice !== undefined) {
    conditions.push(Prisma.sql`p."basePrice" >= ${filters.minPrice}`);
  }

  if (filters.maxPrice !== undefined) {
    conditions.push(Prisma.sql`p."basePrice" <= ${filters.maxPrice}`);
  }

  if (filters.q) {
    const pattern = `%${escapeLikePattern(filters.q)}%`;
    conditions.push(
      Prisma.sql`(p."name" ILIKE ${pattern} ESCAPE '\\' OR p."description" ILIKE ${pattern} ESCAPE '\\')`,
    );
  }

  return Prisma.join(conditions, " AND ");
}

async function computeFacets(filters: ProductListQuery): Promise<ProductFacets> {
  const whereCategories = buildFacetWhereSql(filters, "category");
  const whereDietary = buildFacetWhereSql(filters, "dietary");
  const whereTypes = buildFacetWhereSql(filters, "type");

  const [categoryRows, dietaryRows, typeRows] = await Promise.all([
    // Category counts with all filters except `category`
    prisma.$queryRaw<Array<{ slug: string; count: number }>>(Prisma.sql`
      SELECT c."slug" AS "slug", COUNT(*)::int AS "count"
      FROM "Product" p
      INNER JOIN "Category" c ON c."id" = p."categoryId"
      WHERE ${whereCategories}
      GROUP BY c."slug", c."sortOrder"
      ORDER BY c."sortOrder" ASC, c."slug" ASC
    `),
    // Dietary tag counts (unnesting PostgreSQL text[]) with all filters except `dietary`
    prisma.$queryRaw<Array<{ tag: string; count: number }>>(Prisma.sql`
      SELECT tag AS "tag", COUNT(DISTINCT p."id")::int AS "count"
      FROM "Product" p
      INNER JOIN "Category" c ON c."id" = p."categoryId"
      CROSS JOIN LATERAL unnest(p."dietaryTags") AS tag
      WHERE ${whereDietary}
      GROUP BY tag
      ORDER BY "count" DESC, tag ASC
    `),
    // ProductType counts with all filters except `type`
    prisma.$queryRaw<Array<{ type: ProductType; count: number }>>(Prisma.sql`
      SELECT p."productType"::text AS "type", COUNT(*)::int AS "count"
      FROM "Product" p
      INNER JOIN "Category" c ON c."id" = p."categoryId"
      WHERE ${whereTypes}
      GROUP BY p."productType"
      ORDER BY p."productType" ASC
    `),
  ]);

  return {
    categories: categoryRows,
    dietary: dietaryRows,
    types: typeRows,
  };
}

export async function listCategories() {
  return prisma.category.findMany({
    select: {
      id: true,
      name: true,
      slug: true,
      image: true,
      sortOrder: true,
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
}

export async function listActiveDeliveryZones() {
  return prisma.deliveryZone.findMany({
    where: { isActive: true },
    select: {
      id: true,
      name: true,
      fee: true,
    },
    orderBy: [{ name: "asc" }],
  });
}

export async function listProducts(filters: ProductListQuery): Promise<{
  items: ProductListItem[];
  meta: { page: number; pageSize: number; total: number };
  facets: ProductFacets;
}> {
  const where = buildPrismaWhere(filters);
  const orderBy = buildOrderBy(filters.sort);
  const skip = (filters.page - 1) * filters.pageSize;

  const [rows, total, facets] = await Promise.all([
    prisma.product.findMany({
      where,
      orderBy,
      skip,
      take: filters.pageSize,
      select: {
        id: true,
        name: true,
        slug: true,
        productType: true,
        images: true,
        basePrice: true,
        dietaryTags: true,
        leadTimeHours: true,
        category: {
          select: { slug: true },
        },
      },
    }),
    prisma.product.count({ where }),
    computeFacets(filters),
  ]);

  const items: ProductListItem[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    categorySlug: row.category.slug,
    productType: row.productType,
    image: row.images[0] ?? null,
    basePrice: row.basePrice,
    dietaryTags: row.dietaryTags,
    leadTimeHours: row.leadTimeHours,
  }));

  return {
    items,
    meta: {
      page: filters.page,
      pageSize: filters.pageSize,
      total,
    },
    facets,
  };
}

export async function getProductBySlug(
  slug: string,
): Promise<ProductDetail | null> {
  const product = await prisma.product.findFirst({
    where: { slug, isActive: true },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      productType: true,
      productionLine: true,
      images: true,
      basePrice: true,
      leadTimeHours: true,
      dietaryTags: true,
      allergens: true,
      category: {
        select: { slug: true },
      },
      sizes: {
        select: {
          id: true,
          name: true,
          price: true,
          servings: true,
          sortOrder: true,
        },
        orderBy: [{ sortOrder: "asc" }, { price: "asc" }],
      },
      options: {
        where: { isActive: true },
        select: {
          id: true,
          group: true,
          name: true,
          priceDelta: true,
          isDefault: true,
          sortOrder: true,
        },
        orderBy: [{ group: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
      },
    },
  });

  if (!product) {
    return null;
  }

  const groupedOptions: ProductDetail["options"] = {};
  for (const option of product.options) {
    const list = groupedOptions[option.group] ?? [];
    list.push({
      id: option.id,
      name: option.name,
      priceDelta: option.priceDelta,
      isDefault: option.isDefault,
      sortOrder: option.sortOrder,
    });
    groupedOptions[option.group] = list;
  }

  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    categorySlug: product.category.slug,
    productType: product.productType,
    image: product.images[0] ?? null,
    basePrice: product.basePrice,
    dietaryTags: product.dietaryTags,
    leadTimeHours: product.leadTimeHours,
    description: product.description,
    images: product.images,
    allergens: product.allergens,
    productionLine: product.productionLine,
    sizes: product.sizes,
    options: groupedOptions,
  };
}
