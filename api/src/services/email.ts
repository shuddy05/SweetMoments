import { env } from "../config/env.js";
import { OtpPurpose } from "../generated/prisma/client.js";
import { logger } from "../lib/logger.js";

const BREVO_SMTP_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

export interface EmailMessage {
  to: string;
  toName?: string;
  subject: string;
  htmlContent: string;
  meta?: {
    kind: "OTP" | "ACCOUNT_EXISTS";
    purpose?: OtpPurpose;
    otpCode?: string;
  };
}

type TestEmailSender = (message: EmailMessage) => Promise<void> | void;

let testEmailSender: TestEmailSender | null = null;

export function setEmailSenderForTests(sender: TestEmailSender | null): void {
  if (env.NODE_ENV !== "test") {
    throw new Error("setEmailSenderForTests may only be used in test mode");
  }
  testEmailSender = sender;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  if (env.NODE_ENV === "test" && testEmailSender) {
    await testEmailSender(message);
    return;
  }

  if (!env.BREVO_API_KEY || !env.BREVO_SENDER_EMAIL) {
    if (env.NODE_ENV === "development") {
      // Development-only console fallback when Brevo is not configured
      console.info(
        `\n[DEV EMAIL FALLBACK]\nTo: ${message.to}\nSubject: ${message.subject}\n${message.htmlContent}\n`,
      );
      return;
    }

    throw new Error("Brevo email configuration is missing");
  }

  const response = await fetch(BREVO_SMTP_ENDPOINT, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "api-key": env.BREVO_API_KEY,
    },
    body: JSON.stringify({
      sender: {
        name: env.BREVO_SENDER_NAME,
        email: env.BREVO_SENDER_EMAIL,
      },
      to: [
        {
          email: message.to,
          ...(message.toName ? { name: message.toName } : {}),
        },
      ],
      subject: message.subject,
      htmlContent: message.htmlContent,
    }),
  });

  if (!response.ok) {
    const responseText = await response.text().catch(() => "");
    logger.error(
      { status: response.status, provider: "brevo", body: responseText.slice(0, 300) },
      "Failed to send transactional email via Brevo",
    );
    throw new Error(`Brevo email API failed with status ${response.status}`);
  }
}

export async function sendOtpEmail(params: {
  to: string;
  name?: string;
  code: string;
  purpose: OtpPurpose;
}): Promise<void> {
  const safeName = params.name ? escapeHtml(params.name) : "there";
  const isVerify = params.purpose === OtpPurpose.EMAIL_VERIFY;

  const subject = isVerify
    ? "Verify your SweetMoments email"
    : "Reset your SweetMoments password";

  const heading = isVerify
    ? "Verify your email address"
    : "Reset your password";

  const intro = isVerify
    ? "Use the 6-digit code below to finish setting up your SweetMoments account."
    : "Use the 6-digit code below to reset your SweetMoments password.";

  const htmlContent = [
    "<!doctype html>",
    "<html><body style=\"font-family:sans-serif;color:#2b151c;line-height:1.5;\">",
    `<h2 style="margin-bottom:8px;">${heading}</h2>`,
    `<p>Hi ${safeName},</p>`,
    `<p>${intro}</p>`,
    `<p style="font-size:28px;font-weight:bold;letter-spacing:6px;margin:20px 0;">${params.code}</p>`,
    "<p>This code expires in 10 minutes. If you did not request it, you can ignore this email.</p>",
    "<p style=\"font-size:12px;color:#6b525a;\">SweetMoments (Demo project, not a real business)</p>",
    "</body></html>",
  ].join("");

  await sendEmail({
    to: params.to,
    toName: params.name,
    subject,
    htmlContent,
    meta: {
      kind: "OTP",
      purpose: params.purpose,
      otpCode: params.code,
    },
  });
}

export async function sendAccountExistsEmail(params: {
  to: string;
  name?: string;
}): Promise<void> {
  const safeName = params.name ? escapeHtml(params.name) : "there";

  const htmlContent = [
    "<!doctype html>",
    "<html><body style=\"font-family:sans-serif;color:#2b151c;line-height:1.5;\">",
    "<h2 style=\"margin-bottom:8px;\">You already have a SweetMoments account</h2>",
    `<p>Hi ${safeName},</p>`,
    "<p>Someone just tried to register a SweetMoments account using this email address. You already have a verified account with us.</p>",
    "<p>If this was you, sign in with your password or use the forgot-password option to reset it. If it wasn't you, you can safely ignore this message.</p>",
    "<p style=\"font-size:12px;color:#6b525a;\">SweetMoments (Demo project, not a real business)</p>",
    "</body></html>",
  ].join("");

  await sendEmail({
    to: params.to,
    toName: params.name,
    subject: "Your SweetMoments account",
    htmlContent,
    meta: {
      kind: "ACCOUNT_EXISTS",
    },
  });
}
