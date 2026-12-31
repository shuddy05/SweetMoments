import crypto from "node:crypto";
import { Router } from "express";
import { env } from "../config/env.js";
import { AppError } from "../middleware/error-handler.js";
import { runCleanup } from "../services/cleanup.js";

export const internalRouter = Router();

internalRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

function verifyCronSecret(provided: string | undefined): void {
  if (!provided || provided.length === 0) {
    throw new AppError(401, "UNAUTHENTICATED", "Missing cron secret");
  }

  const expectedDigest = crypto
    .createHash("sha256")
    .update(env.CRON_SECRET)
    .digest();
  const providedDigest = crypto
    .createHash("sha256")
    .update(provided)
    .digest();

  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    throw new AppError(401, "UNAUTHENTICATED", "Invalid cron secret");
  }
}

internalRouter.post("/cron/cleanup", async (req, res) => {
  verifyCronSecret(req.header("x-cron-secret"));
  const counts = await runCleanup();
  res.status(200).json({ data: counts });
});
