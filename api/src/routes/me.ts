import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import {
  requireAuth,
  SAFE_USER_SELECT,
  sanitizeUser,
} from "../middleware/auth.js";
import { AppError } from "../middleware/error-handler.js";

export const meRouter = Router();

meRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

meRouter.use(requireAuth);

const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1, "Name cannot be empty").max(120).optional(),
    phone: z.string().trim().min(7).max(25).nullable().optional(),
  })
  .refine((data) => data.name !== undefined || data.phone !== undefined, {
    message: "Provide at least one field to update",
  });

const createAddressSchema = z.object({
  label: z.string().trim().min(1, "Label is required").max(60),
  line1: z.string().trim().min(1, "Address line 1 is required").max(200),
  line2: z.string().trim().max(200).nullable().optional(),
  zoneId: z.string().trim().min(1, "Delivery zone is required"),
  phone: z.string().trim().min(7).max(25).nullable().optional(),
  isDefault: z.boolean().optional().default(false),
});

const updateAddressSchema = z
  .object({
    label: z.string().trim().min(1).max(60).optional(),
    line1: z.string().trim().min(1).max(200).optional(),
    line2: z.string().trim().max(200).nullable().optional(),
    zoneId: z.string().trim().min(1).optional(),
    phone: z.string().trim().min(7).max(25).nullable().optional(),
    isDefault: z.boolean().optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: "Provide at least one field to update",
  });

const addressIdParamSchema = z.object({
  id: z.string().trim().min(1, "Address ID is required"),
});

const ADDRESS_INCLUDE = {
  zone: {
    select: {
      id: true,
      name: true,
      fee: true,
    },
  },
} as const;

meRouter.get("/", (req, res) => {
  if (!req.user) {
    throw new AppError(401, "UNAUTHENTICATED", "Authentication required");
  }

  res.status(200).json({
    data: sanitizeUser(req.user),
  });
});

meRouter.patch("/", async (req, res) => {
  if (!req.user) {
    throw new AppError(401, "UNAUTHENTICATED", "Authentication required");
  }

  const input = updateProfileSchema.parse(req.body);

  const updated = await prisma.user.update({
    where: { id: req.user.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
    },
    select: SAFE_USER_SELECT,
  });

  res.status(200).json({
    data: sanitizeUser(updated),
  });
});

meRouter.get("/addresses", async (req, res) => {
  if (!req.user) {
    throw new AppError(401, "UNAUTHENTICATED", "Authentication required");
  }

  const addresses = await prisma.address.findMany({
    where: { userId: req.user.id },
    include: ADDRESS_INCLUDE,
    orderBy: [{ isDefault: "desc" }, { id: "asc" }],
  });

  res.status(200).json({
    data: addresses,
  });
});

meRouter.post("/addresses", async (req, res) => {
  if (!req.user) {
    throw new AppError(401, "UNAUTHENTICATED", "Authentication required");
  }

  const input = createAddressSchema.parse(req.body);
  const userId = req.user.id;

  const zone = await prisma.deliveryZone.findFirst({
    where: { id: input.zoneId, isActive: true },
    select: { id: true },
  });

  if (!zone) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Selected delivery zone is not available",
      { field: "zoneId" },
    );
  }

  const address = await prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.address.updateMany({
        where: { userId, isDefault: true },
        data: { isDefault: false },
      });
    }

    return tx.address.create({
      data: {
        userId,
        label: input.label,
        line1: input.line1,
        line2: input.line2 ?? null,
        zoneId: input.zoneId,
        phone: input.phone ?? null,
        isDefault: input.isDefault,
      },
      include: ADDRESS_INCLUDE,
    });
  });

  res.status(201).json({
    data: address,
  });
});

meRouter.patch("/addresses/:id", async (req, res) => {
  if (!req.user) {
    throw new AppError(401, "UNAUTHENTICATED", "Authentication required");
  }

  const { id } = addressIdParamSchema.parse(req.params);
  const input = updateAddressSchema.parse(req.body);
  const userId = req.user.id;

  const existing = await prisma.address.findFirst({
    where: { id, userId },
    select: { id: true },
  });

  if (!existing) {
    throw new AppError(404, "NOT_FOUND", "Address not found");
  }

  if (input.zoneId !== undefined) {
    const zone = await prisma.deliveryZone.findFirst({
      where: { id: input.zoneId, isActive: true },
      select: { id: true },
    });

    if (!zone) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Selected delivery zone is not available",
        { field: "zoneId" },
      );
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.address.updateMany({
        where: { userId, isDefault: true, NOT: { id } },
        data: { isDefault: false },
      });
    }

    return tx.address.update({
      where: { id },
      data: {
        ...(input.label !== undefined ? { label: input.label } : {}),
        ...(input.line1 !== undefined ? { line1: input.line1 } : {}),
        ...(input.line2 !== undefined ? { line2: input.line2 } : {}),
        ...(input.zoneId !== undefined ? { zoneId: input.zoneId } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
      },
      include: ADDRESS_INCLUDE,
    });
  });

  res.status(200).json({
    data: updated,
  });
});

meRouter.delete("/addresses/:id", async (req, res) => {
  if (!req.user) {
    throw new AppError(401, "UNAUTHENTICATED", "Authentication required");
  }

  const { id } = addressIdParamSchema.parse(req.params);
  const userId = req.user.id;

  const deleted = await prisma.address.deleteMany({
    where: { id, userId },
  });

  if (deleted.count === 0) {
    throw new AppError(404, "NOT_FOUND", "Address not found");
  }

  res.status(200).json({
    data: { deleted: true },
  });
});
