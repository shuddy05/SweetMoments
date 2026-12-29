import { Router } from "express";
import { logger } from "../lib/logger.js";
import { prisma } from "../lib/prisma.js";

export const healthRouter = Router();

healthRouter.get("/", async (_req, res) => {
  res.setHeader("Cache-Control", "private, no-store");

  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({
      data: {
        status: "ok",
        db: true,
      },
    });
  } catch (err) {
    logger.error({ err }, "Database health check failed");
    res.status(503).json({
      error: {
        code: "SERVICE_UNAVAILABLE",
        message: "Database is unreachable",
        details: { db: false },
      },
    });
  }
});
