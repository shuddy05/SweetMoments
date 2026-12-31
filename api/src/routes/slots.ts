import { Router } from "express";
import { rlRead } from "../middleware/rate-limit.js";
import {
  getSlotAvailability,
  slotAvailabilityQuerySchema,
} from "../services/slots.js";

export const slotsRouter = Router();

slotsRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

slotsRouter.get("/availability", rlRead, async (req, res) => {
  const query = slotAvailabilityQuerySchema.parse(req.query);
  const data = await getSlotAvailability(query);
  res.status(200).json({ data });
});
