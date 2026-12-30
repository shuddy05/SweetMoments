import { Router } from "express";
import { z } from "zod";
import { sendCachedJson } from "../lib/http-cache.js";
import { AppError } from "../middleware/error-handler.js";
import { rlRead } from "../middleware/rate-limit.js";
import {
  getProductBySlug,
  listActiveDeliveryZones,
  listCategories,
  listProducts,
  productListQuerySchema,
} from "../services/catalogue.js";

export const catalogueRouter = Router();

const slugParamSchema = z.object({
  slug: z.string().trim().min(1, "Product slug is required").max(160),
});

catalogueRouter.get("/categories", rlRead, async (req, res) => {
  const categories = await listCategories();
  sendCachedJson(req, res, { data: categories });
});

catalogueRouter.get("/products", rlRead, async (req, res) => {
  const query = productListQuerySchema.parse(req.query);
  const { items, meta, facets } = await listProducts(query);
  sendCachedJson(req, res, {
    data: items,
    meta,
    facets,
  });
});

catalogueRouter.get("/products/:slug", rlRead, async (req, res) => {
  const { slug } = slugParamSchema.parse(req.params);
  const product = await getProductBySlug(slug);

  if (!product) {
    throw new AppError(404, "NOT_FOUND", "Product not found");
  }

  sendCachedJson(req, res, { data: product });
});

catalogueRouter.get("/delivery-zones", rlRead, async (req, res) => {
  const zones = await listActiveDeliveryZones();
  sendCachedJson(req, res, { data: zones });
});
