import { Router } from "express";
import { z } from "zod";
import { OtpPurpose } from "../generated/prisma/client.js";
import {
  hashPassword,
  MIN_PASSWORD_LENGTH,
  verifyDummyPassword,
  verifyPassword,
} from "../lib/password.js";
import { prisma } from "../lib/prisma.js";
import {
  issueTokenPair,
  revokeRefreshToken,
  rotateRefreshToken,
} from "../lib/tokens.js";
import { SAFE_USER_SELECT, sanitizeUser } from "../middleware/auth.js";
import { AppError } from "../middleware/error-handler.js";
import {
  enforceOtpResendCooldown,
  markOtpCooldown,
  rlAuth,
  rlOtpSend,
  rlOtpVerify,
} from "../middleware/rate-limit.js";
import {
  sendAccountExistsEmail,
  sendOtpEmail,
} from "../services/email.js";
import {
  createOtp,
  getOtpCooldownRemainingSeconds,
  normalizeEmail,
  verifyOtp,
} from "../services/otp.js";

export const authRouter = Router();

authRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

const emailSchema = z.string().trim().email("Valid email address is required").max(254);
const passwordSchema = z
  .string()
  .min(
    MIN_PASSWORD_LENGTH,
    `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
  )
  .max(128, "Password must be at most 128 characters");
const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Code must be a 6-digit number");

const registerSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  email: emailSchema,
  phone: z.string().trim().min(7).max(25).optional(),
  password: passwordSchema,
});

const verifyEmailSchema = z.object({
  email: emailSchema,
  code: otpCodeSchema,
});

const resendOtpSchema = z.object({
  email: emailSchema,
  purpose: z.nativeEnum(OtpPurpose),
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required").max(128),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1, "Refresh token is required"),
});

const forgotPasswordSchema = z.object({
  email: emailSchema,
});

const resetPasswordSchema = z.object({
  email: emailSchema,
  code: otpCodeSchema,
  newPassword: passwordSchema,
});

const GENERIC_REGISTER_MESSAGE =
  "If your email can be registered, we have sent a verification code.";
const GENERIC_RESEND_MESSAGE =
  "If an eligible account exists for that email, a verification code has been sent.";
const GENERIC_FORGOT_MESSAGE =
  "If an account exists for that email, a password reset code has been sent.";

authRouter.post("/register", rlAuth, async (req, res) => {
  const input = registerSchema.parse(req.body);
  const email = normalizeEmail(input.email);

  const existing = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      name: true,
      emailVerified: true,
    },
  });

  if (!existing) {
    const passwordHash = await hashPassword(input.password);
    const created = await prisma.user.create({
      data: {
        name: input.name,
        email,
        phone: input.phone ?? null,
        passwordHash,
        emailVerified: false,
      },
      select: { id: true, name: true },
    });

    const { code } = await createOtp(email, OtpPurpose.EMAIL_VERIFY, {
      enforceCooldown: false,
    });
    await markOtpCooldown(email, OtpPurpose.EMAIL_VERIFY);
    await sendOtpEmail({
      to: email,
      name: created.name,
      code,
      purpose: OtpPurpose.EMAIL_VERIFY,
    });
  } else if (existing.emailVerified) {
    await markOtpCooldown(email, OtpPurpose.EMAIL_VERIFY);
    await sendAccountExistsEmail({
      to: email,
      name: existing.name,
    });
  } else {
    const cooldownRemaining = await getOtpCooldownRemainingSeconds(
      email,
      OtpPurpose.EMAIL_VERIFY,
    );
    if (cooldownRemaining === 0) {
      const { code } = await createOtp(email, OtpPurpose.EMAIL_VERIFY, {
        enforceCooldown: false,
      });
      await markOtpCooldown(email, OtpPurpose.EMAIL_VERIFY);
      await sendOtpEmail({
        to: email,
        name: existing.name,
        code,
        purpose: OtpPurpose.EMAIL_VERIFY,
      });
    }
  }

  res.status(202).json({
    data: {
      message: GENERIC_REGISTER_MESSAGE,
    },
  });
});

authRouter.post("/verify-email", rlOtpVerify, async (req, res) => {
  const input = verifyEmailSchema.parse(req.body);
  const email = normalizeEmail(input.email);

  await verifyOtp(email, OtpPurpose.EMAIL_VERIFY, input.code);

  const user = await prisma.user.findUnique({
    where: { email },
    select: SAFE_USER_SELECT,
  });

  if (!user) {
    throw new AppError(400, "INVALID_OTP", "Invalid or expired verification code");
  }

  const verifiedUser = user.emailVerified
    ? user
    : await prisma.user.update({
        where: { id: user.id },
        data: { emailVerified: true },
        select: SAFE_USER_SELECT,
      });

  const tokens = await issueTokenPair(verifiedUser);

  res.status(200).json({
    data: {
      ...tokens,
      user: sanitizeUser(verifiedUser),
    },
  });
});

authRouter.post("/resend-otp", rlOtpSend, async (req, res) => {
  const input = resendOtpSchema.parse(req.body);
  const email = normalizeEmail(input.email);

  await enforceOtpResendCooldown(email, input.purpose);

  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      name: true,
      emailVerified: true,
    },
  });

  const shouldSend =
    user !== null &&
    (input.purpose === OtpPurpose.PASSWORD_RESET || !user.emailVerified);

  if (shouldSend) {
    const { code } = await createOtp(email, input.purpose, {
      enforceCooldown: true,
    });
    await sendOtpEmail({
      to: email,
      name: user.name,
      code,
      purpose: input.purpose,
    });
  }

  res.status(202).json({
    data: {
      message: GENERIC_RESEND_MESSAGE,
    },
  });
});

authRouter.post("/login", rlAuth, async (req, res) => {
  const input = loginSchema.parse(req.body);
  const email = normalizeEmail(input.email);

  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      ...SAFE_USER_SELECT,
      passwordHash: true,
    },
  });

  if (!user) {
    await verifyDummyPassword(input.password);
    throw new AppError(401, "UNAUTHENTICATED", "Invalid email or password");
  }

  const valid = await verifyPassword(input.password, user.passwordHash);
  if (!valid) {
    throw new AppError(401, "UNAUTHENTICATED", "Invalid email or password");
  }

  if (!user.emailVerified) {
    throw new AppError(
      403,
      "EMAIL_NOT_VERIFIED",
      "Please verify your email address before logging in",
    );
  }

  const tokens = await issueTokenPair(user);

  res.status(200).json({
    data: {
      ...tokens,
      user: sanitizeUser(user),
    },
  });
});

authRouter.post("/refresh", rlAuth, async (req, res) => {
  const input = refreshSchema.parse(req.body);
  const tokens = await rotateRefreshToken(input.refreshToken);

  res.status(200).json({
    data: tokens,
  });
});

authRouter.post("/logout", rlAuth, async (req, res) => {
  const input = refreshSchema.parse(req.body);
  await revokeRefreshToken(input.refreshToken);

  res.status(200).json({
    data: {
      message: "Logged out",
    },
  });
});

authRouter.post("/forgot-password", rlOtpSend, async (req, res) => {
  const input = forgotPasswordSchema.parse(req.body);
  const email = normalizeEmail(input.email);

  await enforceOtpResendCooldown(email, OtpPurpose.PASSWORD_RESET);

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, name: true },
  });

  if (user) {
    const { code } = await createOtp(email, OtpPurpose.PASSWORD_RESET, {
      enforceCooldown: true,
    });
    await sendOtpEmail({
      to: email,
      name: user.name,
      code,
      purpose: OtpPurpose.PASSWORD_RESET,
    });
  }

  res.status(202).json({
    data: {
      message: GENERIC_FORGOT_MESSAGE,
    },
  });
});

authRouter.post("/reset-password", rlOtpVerify, async (req, res) => {
  const input = resetPasswordSchema.parse(req.body);
  const email = normalizeEmail(input.email);

  await verifyOtp(email, OtpPurpose.PASSWORD_RESET, input.code);

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  if (!user) {
    throw new AppError(400, "INVALID_OTP", "Invalid or expired verification code");
  }

  const passwordHash = await hashPassword(input.newPassword);
  const now = new Date();

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    }),
    prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: now },
    }),
  ]);

  res.status(200).json({
    data: {
      message: "Password has been reset",
    },
  });
});
