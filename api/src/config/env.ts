import "dotenv/config";
import { z } from "zod";

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalString = z.preprocess(emptyToUndefined, z.string().min(1).optional());
const optionalUrl = z.preprocess(emptyToUndefined, z.string().url().optional());
const optionalEmail = z.preprocess(emptyToUndefined, z.string().email().optional());

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    DIRECT_URL: z.string().min(1, "DIRECT_URL is required"),
    WEB_ORIGIN: z.string().url("WEB_ORIGIN must be a valid URL"),
    JWT_ACCESS_SECRET: z.string().min(1, "JWT_ACCESS_SECRET is required"),
    JWT_REFRESH_SECRET: z.string().min(1, "JWT_REFRESH_SECRET is required"),
    OTP_HMAC_SECRET: z.string().min(1, "OTP_HMAC_SECRET is required"),
    UPSTASH_REDIS_REST_URL: optionalUrl,
    UPSTASH_REDIS_REST_TOKEN: optionalString,
    BREVO_API_KEY: optionalString,
    BREVO_SENDER_EMAIL: optionalEmail,
    BREVO_SENDER_NAME: z.preprocess(
      emptyToUndefined,
      z.string().min(1).default("SweetMoments"),
    ),
  })
  .superRefine((data, ctx) => {
    const hasUpstashUrl = Boolean(data.UPSTASH_REDIS_REST_URL);
    const hasUpstashToken = Boolean(data.UPSTASH_REDIS_REST_TOKEN);

    if (hasUpstashUrl !== hasUpstashToken) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [
          hasUpstashUrl
            ? "UPSTASH_REDIS_REST_TOKEN"
            : "UPSTASH_REDIS_REST_URL",
        ],
        message:
          "UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must both be set together",
      });
    }

    if (data.BREVO_API_KEY && !data.BREVO_SENDER_EMAIL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["BREVO_SENDER_EMAIL"],
        message: "BREVO_SENDER_EMAIL is required when BREVO_API_KEY is set",
      });
    }

    if (data.NODE_ENV === "production") {
      if (!data.UPSTASH_REDIS_REST_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["UPSTASH_REDIS_REST_URL"],
          message: "UPSTASH_REDIS_REST_URL is required in production",
        });
      }
      if (!data.UPSTASH_REDIS_REST_TOKEN) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["UPSTASH_REDIS_REST_TOKEN"],
          message: "UPSTASH_REDIS_REST_TOKEN is required in production",
        });
      }
      if (!data.BREVO_API_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["BREVO_API_KEY"],
          message: "BREVO_API_KEY is required in production",
        });
      }
      if (!data.BREVO_SENDER_EMAIL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["BREVO_SENDER_EMAIL"],
          message: "BREVO_SENDER_EMAIL is required in production",
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("\n");

    console.error(
      `Invalid or missing environment variables:\n${issues}\nCheck api/.env against api/.env.example.`,
    );
    process.exit(1);
  }

  return parsed.data;
}

export const env: Env = loadEnv();
