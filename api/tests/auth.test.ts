import crypto from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { OtpPurpose, Role } from "../src/generated/prisma/client.js";
import { prisma } from "../src/lib/prisma.js";
import { requireAuth, requireRole } from "../src/middleware/auth.js";
import { errorHandler } from "../src/middleware/error-handler.js";
import {
  setEmailSenderForTests,
  type EmailMessage,
} from "../src/services/email.js";
import { createOtp } from "../src/services/otp.js";

const runId = crypto.randomBytes(4).toString("hex");
const createdEmails: string[] = [];
const sentEmails: EmailMessage[] = [];
let ipCounter = 1;

function nextTestEmail(label: string): string {
  const email = `test-${runId}-${label}-${ipCounter}@sweetmoments.test`;
  createdEmails.push(email);
  return email;
}

function nextTestIp(): string {
  const idx = ipCounter++;
  const hex = `${runId.slice(0, 4)}:${idx.toString(16)}`;
  return `2001:db8:${hex}::1`;
}

function latestOtpFor(email: string, purpose?: OtpPurpose): string {
  const matches = sentEmails.filter(
    (msg) =>
      msg.to === email &&
      msg.meta?.kind === "OTP" &&
      (purpose === undefined || msg.meta.purpose === purpose),
  );
  const last = matches.at(-1);
  if (!last?.meta?.otpCode) {
    throw new Error(`No OTP email captured for ${email}`);
  }
  return last.meta.otpCode;
}

const app = createApp();

describe("Auth, OTP, account, role guards, and rate limiting", () => {
  beforeEach(() => {
    sentEmails.length = 0;
    setEmailSenderForTests((msg) => {
      sentEmails.push(msg);
    });
  });

  afterAll(async () => {
    setEmailSenderForTests(null);

    if (createdEmails.length > 0) {
      await prisma.otpCode.deleteMany({
        where: { email: { in: createdEmails } },
      });
      await prisma.user.deleteMany({
        where: { email: { in: createdEmails } },
      });
    }

    await prisma.$disconnect();
  });

  it("completes register, verify OTP, login, /me, addresses, refresh, and logout happy path", async () => {
    const email = nextTestEmail("happy");
    const password = "StrongPassword!123";
    const ip = nextTestIp();

    // 1. Register -> generic 202 and sends OTP email
    const registerRes = await request(app)
      .post("/api/v1/auth/register")
      .set("x-forwarded-for", ip)
      .send({
        name: "Ada Test",
        email,
        phone: "+2348012345678",
        password,
      });

    expect(registerRes.status).toBe(202);
    expect(registerRes.headers["cache-control"]).toBe("private, no-store");
    expect(registerRes.body.data.message).toBeTruthy();

    const otpCode = latestOtpFor(email, OtpPurpose.EMAIL_VERIFY);
    expect(otpCode).toMatch(/^\d{6}$/);

    // 2. Verify email -> marks verified and returns tokens
    const verifyRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .set("x-forwarded-for", ip)
      .send({ email, code: otpCode });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.accessToken).toBeTruthy();
    expect(verifyRes.body.data.refreshToken).toBeTruthy();
    expect(verifyRes.body.data.user.email).toBe(email);
    expect(verifyRes.body.data.user.emailVerified).toBe(true);
    expect(verifyRes.body.data.user.passwordHash).toBeUndefined();

    // 3. Login with verified account
    const loginRes = await request(app)
      .post("/api/v1/auth/login")
      .set("x-forwarded-for", ip)
      .send({ email, password });

    expect(loginRes.status).toBe(200);
    const { accessToken, refreshToken } = loginRes.body.data as {
      accessToken: string;
      refreshToken: string;
    };
    expect(accessToken).toBeTruthy();
    expect(refreshToken).toBeTruthy();

    // 4. GET /me and PATCH /me
    const meRes = await request(app)
      .get("/api/v1/me")
      .set("Authorization", `Bearer ${accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.headers["cache-control"]).toBe("private, no-store");
    expect(meRes.body.data.email).toBe(email);

    const patchMeRes = await request(app)
      .patch("/api/v1/me")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ name: "Ada Updated" });
    expect(patchMeRes.status).toBe(200);
    expect(patchMeRes.body.data.name).toBe("Ada Updated");

    // 5. /me/addresses CRUD using a seeded delivery zone
    const zone = await prisma.deliveryZone.findFirst({
      where: { isActive: true },
    });
    expect(zone).not.toBeNull();

    const createAddrRes = await request(app)
      .post("/api/v1/me/addresses")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({
        label: "Home",
        line1: "14 Admiralty Way, Lekki Phase 1",
        zoneId: zone!.id,
        isDefault: true,
      });
    expect(createAddrRes.status).toBe(201);
    const addressId = createAddrRes.body.data.id as string;

    const listAddrRes = await request(app)
      .get("/api/v1/me/addresses")
      .set("Authorization", `Bearer ${accessToken}`);
    expect(listAddrRes.status).toBe(200);
    expect(listAddrRes.body.data).toHaveLength(1);

    const updateAddrRes = await request(app)
      .patch(`/api/v1/me/addresses/${addressId}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ label: "Office" });
    expect(updateAddrRes.status).toBe(200);
    expect(updateAddrRes.body.data.label).toBe("Office");

    const deleteAddrRes = await request(app)
      .delete(`/api/v1/me/addresses/${addressId}`)
      .set("Authorization", `Bearer ${accessToken}`);
    expect(deleteAddrRes.status).toBe(200);

    // 6. Refresh token rotation
    const refreshRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("x-forwarded-for", ip)
      .send({ refreshToken });
    expect(refreshRes.status).toBe(200);
    const rotatedRefresh = refreshRes.body.data.refreshToken as string;
    expect(rotatedRefresh).toBeTruthy();
    expect(rotatedRefresh).not.toBe(refreshToken);

    // 7. Logout revokes the token
    const logoutRes = await request(app)
      .post("/api/v1/auth/logout")
      .set("x-forwarded-for", ip)
      .send({ refreshToken: rotatedRefresh });
    expect(logoutRes.status).toBe(200);

    const postLogoutRefresh = await request(app)
      .post("/api/v1/auth/refresh")
      .set("x-forwarded-for", ip)
      .send({ refreshToken: rotatedRefresh });
    expect(postLogoutRefresh.status).toBe(401);
    expect(postLogoutRefresh.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("rejects login before email verification with EMAIL_NOT_VERIFIED", async () => {
    const email = nextTestEmail("unverified");
    const password = "StrongPassword!123";
    const ip = nextTestIp();

    const reg = await request(app)
      .post("/api/v1/auth/register")
      .set("x-forwarded-for", ip)
      .send({ name: "Unverified User", email, password });
    expect(reg.status).toBe(202);

    const loginRes = await request(app)
      .post("/api/v1/auth/login")
      .set("x-forwarded-for", ip)
      .send({ email, password });

    expect(loginRes.status).toBe(403);
    expect(loginRes.body.error.code).toBe("EMAIL_NOT_VERIFIED");
  });

  it("returns the same 202 response on duplicate register, creates no duplicate, and sends account-exists notice", async () => {
    const email = nextTestEmail("duplicate");
    const password = "StrongPassword!123";
    const ip = nextTestIp();

    const first = await request(app)
      .post("/api/v1/auth/register")
      .set("x-forwarded-for", ip)
      .send({ name: "First User", email, password });
    expect(first.status).toBe(202);

    const code = latestOtpFor(email, OtpPurpose.EMAIL_VERIFY);
    const verify = await request(app)
      .post("/api/v1/auth/verify-email")
      .set("x-forwarded-for", ip)
      .send({ email, code });
    expect(verify.status).toBe(200);

    sentEmails.length = 0;

    const second = await request(app)
      .post("/api/v1/auth/register")
      .set("x-forwarded-for", ip)
      .send({ name: "Duplicate Attempt", email, password: "AnotherPassword!123" });

    expect(second.status).toBe(202);
    expect(second.body).toEqual(first.body);

    const userCount = await prisma.user.count({ where: { email } });
    expect(userCount).toBe(1);

    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]?.meta?.kind).toBe("ACCOUNT_EXISTS");
  });

  it("invalidates OTP after 5 wrong attempts", async () => {
    const email = nextTestEmail("attempts");
    const password = "StrongPassword!123";
    const ip = nextTestIp();

    await request(app)
      .post("/api/v1/auth/register")
      .set("x-forwarded-for", ip)
      .send({ name: "Attempts User", email, password });

    const realCode = latestOtpFor(email, OtpPurpose.EMAIL_VERIFY);
    const wrongCode = realCode === "000000" ? "111111" : "000000";

    for (let i = 0; i < 5; i += 1) {
      const res = await request(app)
        .post("/api/v1/auth/verify-email")
        .set("x-forwarded-for", ip)
        .send({ email, code: wrongCode });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("INVALID_OTP");
    }

    // 6th attempt using the real code must fail because the OTP is now invalidated
    const finalRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .set("x-forwarded-for", ip)
      .send({ email, code: realCode });
    expect(finalRes.status).toBe(400);
    expect(finalRes.body.error.code).toBe("INVALID_OTP");
  });

  it("rejects an expired OTP with OTP_EXPIRED", async () => {
    const email = nextTestEmail("expired");
    const password = "StrongPassword!123";
    const ip = nextTestIp();

    await request(app)
      .post("/api/v1/auth/register")
      .set("x-forwarded-for", ip)
      .send({ name: "Expired User", email, password });

    const code = latestOtpFor(email, OtpPurpose.EMAIL_VERIFY);

    await prisma.otpCode.updateMany({
      where: { email, purpose: OtpPurpose.EMAIL_VERIFY },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const verifyRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .set("x-forwarded-for", ip)
      .send({ email, code });

    expect(verifyRes.status).toBe(400);
    expect(verifyRes.body.error.code).toBe("OTP_EXPIRED");
  });

  it("rejects OTP resend within 60 seconds with 429 and Retry-After", async () => {
    const email = nextTestEmail("cooldown");
    const password = "StrongPassword!123";
    const ip = nextTestIp();

    const reg = await request(app)
      .post("/api/v1/auth/register")
      .set("x-forwarded-for", ip)
      .send({ name: "Cooldown User", email, password });
    expect(reg.status).toBe(202);

    const resendRes = await request(app)
      .post("/api/v1/auth/resend-otp")
      .set("x-forwarded-for", ip)
      .send({ email, purpose: OtpPurpose.EMAIL_VERIFY });

    expect(resendRes.status).toBe(429);
    expect(resendRes.body.error.code).toBe("RATE_LIMITED");
    expect(Number(resendRes.headers["retry-after"])).toBeGreaterThan(0);

    // Non-existent email enforces the same 60-second cooldown without leaking registration status
    const ghostEmail = nextTestEmail("ghost");
    const firstGhost = await request(app)
      .post("/api/v1/auth/resend-otp")
      .set("x-forwarded-for", nextTestIp())
      .send({ email: ghostEmail, purpose: OtpPurpose.EMAIL_VERIFY });
    expect(firstGhost.status).toBe(202);

    const secondGhost = await request(app)
      .post("/api/v1/auth/resend-otp")
      .set("x-forwarded-for", nextTestIp())
      .send({ email: ghostEmail, purpose: OtpPurpose.EMAIL_VERIFY });
    expect(secondGhost.status).toBe(429);
    expect(secondGhost.body.error.code).toBe("RATE_LIMITED");
  });

  it("rotates refresh tokens and revokes all user sessions when an old refresh token is reused", async () => {
    const email = nextTestEmail("reuse");
    const password = "StrongPassword!123";
    const ip = nextTestIp();

    await request(app)
      .post("/api/v1/auth/register")
      .set("x-forwarded-for", ip)
      .send({ name: "Reuse User", email, password });

    const code = latestOtpFor(email, OtpPurpose.EMAIL_VERIFY);
    const verifyRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .set("x-forwarded-for", ip)
      .send({ email, code });

    const token1 = verifyRes.body.data.refreshToken as string;

    // Rotate token1 -> token2
    const rotateRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("x-forwarded-for", ip)
      .send({ refreshToken: token1 });
    expect(rotateRes.status).toBe(200);
    const token2 = rotateRes.body.data.refreshToken as string;

    // Reuse revoked token1 -> 401 AND revokes token2 as well
    const reuseRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("x-forwarded-for", ip)
      .send({ refreshToken: token1 });
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.error.code).toBe("UNAUTHENTICATED");

    // Now token2 must also be rejected
    const token2Res = await request(app)
      .post("/api/v1/auth/refresh")
      .set("x-forwarded-for", ip)
      .send({ refreshToken: token2 });
    expect(token2Res.status).toBe(401);
    expect(token2Res.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("resets password via OTP and revokes all existing refresh tokens", async () => {
    const email = nextTestEmail("reset");
    const password = "InitialPassword!123";
    const newPassword = "UpdatedPassword!456";
    const ip = nextTestIp();

    await request(app)
      .post("/api/v1/auth/register")
      .set("x-forwarded-for", ip)
      .send({ name: "Reset User", email, password });

    const verifyCode = latestOtpFor(email, OtpPurpose.EMAIL_VERIFY);
    const verifyRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .set("x-forwarded-for", ip)
      .send({ email, code: verifyCode });
    const oldRefreshToken = verifyRes.body.data.refreshToken as string;

    const forgotRes = await request(app)
      .post("/api/v1/auth/forgot-password")
      .set("x-forwarded-for", ip)
      .send({ email });
    expect(forgotRes.status).toBe(202);

    const resetCode = latestOtpFor(email, OtpPurpose.PASSWORD_RESET);
    const resetRes = await request(app)
      .post("/api/v1/auth/reset-password")
      .set("x-forwarded-for", ip)
      .send({ email, code: resetCode, newPassword });
    expect(resetRes.status).toBe(200);

    // Old refresh token is revoked
    const oldRefreshAttempt = await request(app)
      .post("/api/v1/auth/refresh")
      .set("x-forwarded-for", ip)
      .send({ refreshToken: oldRefreshToken });
    expect(oldRefreshAttempt.status).toBe(401);

    // New password works
    const loginRes = await request(app)
      .post("/api/v1/auth/login")
      .set("x-forwarded-for", ip)
      .send({ email, password: newPassword });
    expect(loginRes.status).toBe(200);
  });

  it("returns 429 with Retry-After after exceeding 5 login attempts per minute for the same IP+email", async () => {
    const email = nextTestEmail("ratelimit");
    const ip = nextTestIp();

    const firstFive = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post("/api/v1/auth/login")
          .set("x-forwarded-for", ip)
          .send({ email, password: "WrongPassword!123" }),
      ),
    );
    for (const res of firstFive) {
      expect(res.status).toBe(401);
    }

    const blocked = await request(app)
      .post("/api/v1/auth/login")
      .set("x-forwarded-for", ip)
      .send({ email, password: "WrongPassword!123" });

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("rejects a CUSTOMER token on an OWNER-protected route via requireAuth + requireRole", async () => {
    const email = nextTestEmail("rbac");
    const password = "StrongPassword!123";
    const ip = nextTestIp();

    await request(app)
      .post("/api/v1/auth/register")
      .set("x-forwarded-for", ip)
      .send({ name: "Customer Role", email, password });

    const { code } = await createOtp(email, OtpPurpose.EMAIL_VERIFY, {
      enforceCooldown: false,
    });
    const verifyRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .set("x-forwarded-for", ip)
      .send({ email, code });
    const accessToken = verifyRes.body.data.accessToken as string;

    const testApp = express();
    testApp.get(
      "/owner-check",
      requireAuth,
      requireRole(Role.OWNER),
      (_req, res) => {
        res.status(200).json({ data: { secret: true } });
      },
    );
    testApp.use(errorHandler);

    const res = await request(testApp)
      .get("/owner-check")
      .set("Authorization", `Bearer ${accessToken}`);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });
});
