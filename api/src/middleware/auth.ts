import type { NextFunction, Request, Response } from "express";
import type { Role } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { verifyAccessToken } from "../lib/tokens.js";
import type { SafeUser } from "../types/express.js";
import { AppError } from "./error-handler.js";

export const SAFE_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  emailVerified: true,
  createdAt: true,
} as const;

export function sanitizeUser(user: SafeUser): SafeUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    emailVerified: user.emailVerified,
    createdAt: user.createdAt,
  };
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new AppError(401, "UNAUTHENTICATED", "Authentication required");
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    throw new AppError(401, "UNAUTHENTICATED", "Authentication required");
  }

  const payload = await verifyAccessToken(token);

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: SAFE_USER_SELECT,
  });

  if (!user) {
    throw new AppError(401, "UNAUTHENTICATED", "Account no longer exists");
  }

  req.user = user;
  next();
}

export function requireRole(...allowedRoles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      throw new AppError(401, "UNAUTHENTICATED", "Authentication required");
    }

    if (!allowedRoles.includes(req.user.role)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "You do not have permission to perform this action",
      );
    }

    next();
  };
}
