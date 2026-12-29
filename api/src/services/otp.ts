import crypto from "node:crypto";
import { env } from "../config/env.js";
import { OtpPurpose } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../middleware/error-handler.js";

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashOtpCode(
  email: string,
  purpose: OtpPurpose,
  code: string,
): string {
  const normalized = normalizeEmail(email);
  return crypto
    .createHmac("sha256", env.OTP_HMAC_SECRET)
    .update(`${normalized}:${purpose}:${code}`)
    .digest("hex");
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex, "hex");
  const bBuf = Buffer.from(bHex, "hex");
  if (aBuf.length !== bBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export async function getOtpCooldownRemainingSeconds(
  email: string,
  purpose: OtpPurpose,
): Promise<number> {
  const normalized = normalizeEmail(email);
  const latest = await prisma.otpCode.findFirst({
    where: { email: normalized, purpose },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });

  if (!latest) {
    return 0;
  }

  const elapsedMs = Date.now() - latest.createdAt.getTime();
  if (elapsedMs >= OTP_RESEND_COOLDOWN_MS) {
    return 0;
  }

  return Math.max(1, Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsedMs) / 1000));
}

export async function createOtp(
  email: string,
  purpose: OtpPurpose,
  options: { enforceCooldown?: boolean } = {},
): Promise<{ code: string; expiresAt: Date }> {
  const normalized = normalizeEmail(email);
  const enforceCooldown = options.enforceCooldown ?? true;

  if (enforceCooldown) {
    const retryAfter = await getOtpCooldownRemainingSeconds(normalized, purpose);
    if (retryAfter > 0) {
      throw new AppError(
        429,
        "RATE_LIMITED",
        "Please wait before requesting another verification code",
        { retryAfter },
        { "Retry-After": String(retryAfter) },
      );
    }
  }

  const code = generateOtpCode();
  const codeHash = hashOtpCode(normalized, purpose, code);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

  await prisma.$transaction([
    prisma.otpCode.updateMany({
      where: {
        email: normalized,
        purpose,
        consumedAt: null,
      },
      data: { consumedAt: now },
    }),
    prisma.otpCode.create({
      data: {
        email: normalized,
        purpose,
        codeHash,
        expiresAt,
      },
    }),
  ]);

  return { code, expiresAt };
}

export async function verifyOtp(
  email: string,
  purpose: OtpPurpose,
  code: string,
): Promise<void> {
  const normalized = normalizeEmail(email);
  const now = new Date();

  const latest = await prisma.otpCode.findFirst({
    where: {
      email: normalized,
      purpose,
      consumedAt: null,
    },
    orderBy: { createdAt: "desc" },
  });

  if (!latest) {
    throw new AppError(400, "INVALID_OTP", "Invalid or expired verification code");
  }

  if (latest.expiresAt <= now) {
    await prisma.otpCode.updateMany({
      where: { id: latest.id, consumedAt: null },
      data: { consumedAt: now },
    });
    throw new AppError(400, "OTP_EXPIRED", "Verification code has expired");
  }

  if (latest.attempts >= OTP_MAX_ATTEMPTS) {
    await prisma.otpCode.updateMany({
      where: { id: latest.id, consumedAt: null },
      data: { consumedAt: now },
    });
    throw new AppError(
      400,
      "INVALID_OTP",
      "Verification code is no longer valid",
    );
  }

  const submittedHash = hashOtpCode(normalized, purpose, code);
  const matches = timingSafeHexEqual(submittedHash, latest.codeHash);

  if (!matches) {
    const updated = await prisma.otpCode.update({
      where: { id: latest.id },
      data: {
        attempts: { increment: 1 },
      },
      select: { attempts: true },
    });

    if (updated.attempts >= OTP_MAX_ATTEMPTS) {
      await prisma.otpCode.updateMany({
        where: { id: latest.id, consumedAt: null },
        data: { consumedAt: now },
      });
    }

    throw new AppError(400, "INVALID_OTP", "Invalid verification code");
  }

  const consumed = await prisma.otpCode.updateMany({
    where: { id: latest.id, consumedAt: null },
    data: { consumedAt: now },
  });

  if (consumed.count === 0) {
    throw new AppError(400, "INVALID_OTP", "Invalid or expired verification code");
  }
}
