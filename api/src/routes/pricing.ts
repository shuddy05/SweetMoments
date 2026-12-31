import { Router } from "express";
import { rlRead } from "../middleware/rate-limit.js";
import { previewPricing, pricingPreviewSchema } from "../services/pricing.js";

export const pricingRouter = Router();

pricingRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

pricingRouter.post("/preview", rlRead, async (req, res) => {
  const input = pricingPreviewSchema.parse(req.body);
  const result = await previewPricing(input);
  res.status(200).json({ data: result });
});
