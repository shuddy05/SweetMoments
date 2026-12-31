import crypto from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { env } from "../config/env.js";
import { Role } from "../generated/prisma/client.js";
import { AppError } from "../middleware/error-handler.js";
import { prisma } from "./prisma.js";

const ACCESS_TOKEN_TTL = "15m";
const ORDER_TOKEN_TTL = "24h";
const REFRESH_TOKEN_BYTES = 48;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const VALID_ROLES = new Set<string>(Object.values(Role));

function getAccessSecretKey(): Uint8Array {
  return new TextEncoder().encode(env.JWT_ACCESS_SECRET);
}

function getOrderTokenSecretKey(): Uint8Array {
  return new TextEncoder().encode(env.ORDER_TOKEN_SECRET);
}

export interface AccessTokenPayload {
  sub: string;
  role: Role;
}

export interface OrderTokenPayload {
  sub: string;
  typ: "order";
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export async function signAccessToken(user: {
  id: string;
  role: Role;
}): Promise<string> {
  return new SignJWT({ role: user.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(ACCESS_TOKEN_TTL)
    .sign(getAccessSecretKey());
}

export async function verifyAccessToken(
  token: string,
): Promise<AccessTokenPayload> {
  try {
    const { payload } = await jwtVerify(token, getAccessSecretKey(), {
      algorithms: ["HS256"],
    });

    if (
      payload.typ === "order" ||
      typeof payload.sub !== "string" ||
      payload.sub.length === 0 ||
      typeof payload.role !== "string" ||
      !VALID_ROLES.has(payload.role)
    ) {
      throw new AppError(401, "UNAUTHENTICATED", "Invalid access token");
    }

    return {
      sub: payload.sub,
      role: payload.role as Role,
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(401, "UNAUTHENTICATED", "Invalid or expired access token");
  }
}

export async function signOrderAccessToken(orderId: string): Promise<string> {
  return new SignJWT({ typ: "order" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(orderId)
    .setIssuedAt()
    .setExpirationTime(ORDER_TOKEN_TTL)
    .sign(getOrderTokenSecretKey());
}

export async function verifyOrderAccessToken(
  token: string,
): Promise<OrderTokenPayload> {
  try {
    const { payload } = await jwtVerify(token, getOrderTokenSecretKey(), {
      algorithms: ["HS256"],
    });

    if (
      typeof payload.sub !== "string" ||
      payload.sub.length === 0 ||
      payload.typ !== "order"
    ) {
      throw new AppError(401, "UNAUTHENTICATED", "Invalid order access token");
    }

    return {
      sub: payload.sub,
      typ: "order",
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(
      401,
      "UNAUTHENTICATED",
      "Invalid or expired order access token",
    );
  }
}

export function generateRefreshToken(): string {
  return crypto.randomBytes(REFRESH_TOKEN_BYTES).toString("base64url");
}

export function hashRefreshToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export async function issueTokenPair(user: {
  id: string;
  role: Role;
}): Promise<TokenPair> {
  const accessToken = await signAccessToken(user);
  const refreshToken = generateRefreshToken();
  const tokenHash = hashRefreshToken(refreshToken);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash,
      expiresAt,
    },
  });

  return { accessToken, refreshToken };
}

export async function revokeAllUserRefreshTokens(userId: string): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function rotateRefreshToken(rawToken: string): Promise<TokenPair> {
  const tokenHash = hashRefreshToken(rawToken);
  const now = new Date();

  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: {
      user: {
        select: { id: true, role: true },
      },
    },
  });

  if (!existing) {
    throw new AppError(401, "UNAUTHENTICATED", "Invalid refresh token");
  }

  if (existing.revokedAt !== null) {
    // Reuse of a revoked refresh token indicates possible token theft.
    await revokeAllUserRefreshTokens(existing.userId);
    throw new AppError(
      401,
      "UNAUTHENTICATED",
      "Refresh token has already been used; all sessions revoked",
    );
  }

  if (existing.expiresAt <= now) {
    throw new AppError(401, "UNAUTHENTICATED", "Refresh token has expired");
  }

  const nextRefreshToken = generateRefreshToken();
  const nextTokenHash = hashRefreshToken(nextRefreshToken);
  const nextExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

  const rotated = await prisma.$transaction(async (tx) => {
    const revoked = await tx.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: now },
    });

    if (revoked.count === 0) {
      await tx.refreshToken.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      return false;
    }

    await tx.refreshToken.create({
      data: {
        userId: existing.userId,
        tokenHash: nextTokenHash,
        expiresAt: nextExpiresAt,
      },
    });

    return true;
  });

  if (!rotated) {
    throw new AppError(
      401,
      "UNAUTHENTICATED",
      "Refresh token has already been used; all sessions revoked",
    );
  }

  const accessToken = await signAccessToken(existing.user);
  return { accessToken, refreshToken: nextRefreshToken };
}

export async function revokeRefreshToken(rawToken: string): Promise<void> {
  const tokenHash = hashRefreshToken(rawToken);
  await prisma.refreshToken.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
