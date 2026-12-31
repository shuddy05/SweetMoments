import { Ratelimit, type Duration } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { env } from "../config/env.js";
import type { OtpPurpose } from "../generated/prisma/client.js";
import { getClientIp } from "../lib/ip.js";
import { logger } from "../lib/logger.js";
import { normalizeEmail, OTP_RESEND_COOLDOWN_MS } from "../services/otp.js";
import { AppError } from "./error-handler.js";

export interface RateLimitResult {
  success: boolean;
  reset: number;
}

export interface RateLimitBackend {
  limit(key: string): Promise<RateLimitResult>;
}

type FailMode = "open" | "closed";

const KEY_PREFIX = "sweetmoments:rl";

function parseDurationMs(window: Duration): number {
  const match = /^(\d+)\s*(ms|s|m|h|d)$/.exec(window.trim());
  if (!match) {
    throw new Error(`Unsupported rate limit duration: ${window}`);
  }
  const amount = Number.parseInt(match[1] ?? "0", 10);
  const unit = match[2];
  switch (unit) {
    case "ms":
      return amount;
    case "s":
      return amount * 1000;
    case "m":
      return amount * 60 * 1000;
    case "h":
      return amount * 60 * 60 * 1000;
    case "d":
      return amount * 24 * 60 * 60 * 1000;
    default:
      throw new Error(`Unsupported rate limit unit: ${unit}`);
  }
}

class MemorySlidingWindowBackend implements RateLimitBackend {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly hits = new Map<string, number[]>();

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  async limit(key: string): Promise<RateLimitResult> {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const timestamps = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0] ?? now;
      this.hits.set(key, timestamps);
      return {
        success: false,
        reset: oldest + this.windowMs,
      };
    }

    timestamps.push(now);
    this.hits.set(key, timestamps);
    return {
      success: true,
      reset: now + this.windowMs,
    };
  }
}

let cachedRedis: Redis | null | undefined;

function getRedisClient(): Redis | null {
  if (cachedRedis !== undefined) {
    return cachedRedis;
  }

  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    cachedRedis = new Redis({
      url: env.UPSTASH_REDIS_REST_URL,
      token: env.UPSTASH_REDIS_REST_TOKEN,
    });
    return cachedRedis;
  }

  if (env.NODE_ENV === "production") {
    throw new Error("Upstash Redis configuration is required in production");
  }

  logger.warn(
    "Upstash Redis env vars are missing; using in-memory rate limiter (development/test only)",
  );
  cachedRedis = null;
  return null;
}

function createBackend(
  name: string,
  maxRequests: number,
  window: Duration,
): RateLimitBackend {
  const redis = getRedisClient();
  if (!redis) {
    return new MemorySlidingWindowBackend(maxRequests, parseDurationMs(window));
  }

  const ratelimit = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(maxRequests, window),
    prefix: `${KEY_PREFIX}:${name}`,
  });

  return {
    async limit(key: string): Promise<RateLimitResult> {
      const result = await ratelimit.limit(key);
      return {
        success: result.success,
        reset: result.reset,
      };
    },
  };
}

interface LimitRule {
  backend: RateLimitBackend;
  keyFn: (req: Request) => string | null;
}

export function createRateLimitMiddleware(options: {
  name: string;
  failMode: FailMode;
  rules: LimitRule[];
}): RequestHandler {
  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      for (const rule of options.rules) {
        const key = rule.keyFn(req);
        if (!key) {
          continue;
        }

        const result = await rule.backend.limit(key);
        if (!result.success) {
          const retryAfter = Math.max(
            1,
            Math.ceil((result.reset - Date.now()) / 1000),
          );
          res.setHeader("Retry-After", String(retryAfter));
          res.status(429).json({
            error: {
              code: "RATE_LIMITED",
              message: "Too many requests. Please try again later.",
              details: { retryAfter },
            },
          });
          return;
        }
      }

      next();
    } catch (err) {
      if (options.failMode === "closed") {
        logger.error(
          { err, limiter: options.name },
          "Rate limiter backend unavailable; failing closed",
        );
        res.status(503).json({
          error: {
            code: "SERVICE_UNAVAILABLE",
            message: "Service temporarily unavailable. Please try again shortly.",
            details: {},
          },
        });
        return;
      }

      logger.warn(
        { err, limiter: options.name },
        "Rate limiter backend unavailable; failing open",
      );
      next();
    }
  };
}

function getRequestEmail(req: Request): string | null {
  const body = req.body as Record<string, unknown> | undefined;
  if (body && typeof body.email === "string" && body.email.trim().length > 0) {
    return normalizeEmail(body.email);
  }
  const queryEmail = req.query.email;
  if (typeof queryEmail === "string" && queryEmail.trim().length > 0) {
    return normalizeEmail(queryEmail);
  }
  return null;
}

const ipKey = (req: Request): string => getClientIp(req);
const ipEmailKey = (req: Request): string => {
  const ip = getClientIp(req);
  const email = getRequestEmail(req);
  return email ? `${ip}:${email}` : ip;
};
const emailOnlyKey = (req: Request): string | null => getRequestEmail(req);

// Global safety net: 300 requests per minute per IP
export const globalRateLimit = createRateLimitMiddleware({
  name: "global",
  failMode: "open",
  rules: [{ backend: createBackend("global", 300, "1 m"), keyFn: ipKey }],
});

// RL_AUTH: 5/min per IP+email, 20/hour per IP (fail closed)
export const rlAuth = createRateLimitMiddleware({
  name: "auth",
  failMode: "closed",
  rules: [
    { backend: createBackend("auth_min", 5, "1 m"), keyFn: ipEmailKey },
    { backend: createBackend("auth_hour", 20, "1 h"), keyFn: ipKey },
  ],
});

// RL_OTP_SEND: 3 per 10 min per email (and IP+email), 10/hour per IP (fail closed)
export const rlOtpSend = createRateLimitMiddleware({
  name: "otp_send",
  failMode: "closed",
  rules: [
    { backend: createBackend("otp_send_email", 3, "10 m"), keyFn: emailOnlyKey },
    { backend: createBackend("otp_send_ip_email", 3, "10 m"), keyFn: ipEmailKey },
    { backend: createBackend("otp_send_ip_hour", 10, "1 h"), keyFn: ipKey },
  ],
});

// RL_OTP_VERIFY: 10 per 10 min per IP (fail closed)
export const rlOtpVerify = createRateLimitMiddleware({
  name: "otp_verify",
  failMode: "closed",
  rules: [{ backend: createBackend("otp_verify_ip", 10, "10 m"), keyFn: ipKey }],
});

// RL_READ: 120/min per IP (fail open)
export const rlRead = createRateLimitMiddleware({
  name: "read",
  failMode: "open",
  rules: [{ backend: createBackend("read_ip", 120, "1 m"), keyFn: ipKey }],
});

// RL_HOLD: 10/min per IP (fail closed; paired with the 3-active-holds-per-IP cap)
export const rlHold = createRateLimitMiddleware({
  name: "hold",
  failMode: "closed",
  rules: [{ backend: createBackend("hold_ip", 10, "1 m"), keyFn: ipKey }],
});

export const MAX_ACTIVE_HOLDS_PER_IP = 3;
const HOLD_CAP_KEY_TTL_SECONDS = 15 * 60;

// In-memory fallback used only in development/test when Upstash Redis is not configured
const memoryIpHolds = new Map<string, Map<string, number>>();
const memoryOrderToIp = new Map<string, string>();

function ipHoldSetKey(ip: string): string {
  return `holds:ip:${ip}`;
}

function orderHoldLookupKey(orderId: string): string {
  return `holds:order:${orderId}`;
}

export async function checkIpHoldCap(
  ip: string,
  now: Date = new Date(),
): Promise<void> {
  const nowMs = now.getTime();
  const key = ipHoldSetKey(ip);
  const redis = getRedisClient();

  if (!redis) {
    const entries = memoryIpHolds.get(key) ?? new Map<string, number>();
    for (const [orderId, expiresAtMs] of entries) {
      if (expiresAtMs <= nowMs) {
        entries.delete(orderId);
        memoryOrderToIp.delete(orderId);
      }
    }
    memoryIpHolds.set(key, entries);

    if (entries.size >= MAX_ACTIVE_HOLDS_PER_IP) {
      const earliestExpiry = Math.min(...entries.values());
      const retryAfter = Math.max(1, Math.ceil((earliestExpiry - nowMs) / 1000));
      throw new AppError(
        429,
        "RATE_LIMITED",
        `Maximum of ${MAX_ACTIVE_HOLDS_PER_IP} active unpaid order holds reached. Please complete or cancel an existing order first.`,
        { maxActiveHolds: MAX_ACTIVE_HOLDS_PER_IP, retryAfter },
        { "Retry-After": String(retryAfter) },
      );
    }
    return;
  }

  try {
    await redis.zremrangebyscore(key, 0, nowMs);
    const activeCount = await redis.zcard(key);

    if (activeCount >= MAX_ACTIVE_HOLDS_PER_IP) {
      let retryAfter = 60;
      const earliest = await redis.zrange<Array<string | number>>(key, 0, 0, {
        withScores: true,
      });
      const earliestScore = Number(earliest[1]);
      if (Number.isFinite(earliestScore) && earliestScore > nowMs) {
        retryAfter = Math.max(1, Math.ceil((earliestScore - nowMs) / 1000));
      }

      throw new AppError(
        429,
        "RATE_LIMITED",
        `Maximum of ${MAX_ACTIVE_HOLDS_PER_IP} active unpaid order holds reached. Please complete or cancel an existing order first.`,
        { maxActiveHolds: MAX_ACTIVE_HOLDS_PER_IP, retryAfter },
        { "Retry-After": String(retryAfter) },
      );
    }
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    logger.error(
      { err, key: "holds_ip_cap" },
      "Redis unavailable during IP hold cap check; failing closed",
    );
    throw new AppError(
      503,
      "SERVICE_UNAVAILABLE",
      "Service temporarily unavailable. Please try again shortly.",
    );
  }
}

export async function recordIpHold(
  ip: string,
  orderId: string,
  expiresAtMs: number,
): Promise<void> {
  const key = ipHoldSetKey(ip);
  const orderKey = orderHoldLookupKey(orderId);
  const redis = getRedisClient();

  if (!redis) {
    const entries = memoryIpHolds.get(key) ?? new Map<string, number>();
    entries.set(orderId, expiresAtMs);
    memoryIpHolds.set(key, entries);
    memoryOrderToIp.set(orderId, ip);
    return;
  }

  try {
    await redis.zadd(key, { score: expiresAtMs, member: orderId });
    await redis.expire(key, HOLD_CAP_KEY_TTL_SECONDS);
    await redis.set(orderKey, ip, { ex: HOLD_CAP_KEY_TTL_SECONDS });
  } catch (err) {
    logger.warn(
      { err, orderId },
      "Failed to record IP hold in Redis after order creation",
    );
  }
}

export async function releaseIpHold(orderId: string): Promise<void> {
  const orderKey = orderHoldLookupKey(orderId);
  const redis = getRedisClient();

  if (!redis) {
    const ip = memoryOrderToIp.get(orderId);
    if (ip) {
      memoryIpHolds.get(ipHoldSetKey(ip))?.delete(orderId);
      memoryOrderToIp.delete(orderId);
    }
    return;
  }

  try {
    const ip = await redis.get<string>(orderKey);
    if (ip) {
      await redis.zrem(ipHoldSetKey(ip), orderId);
      await redis.del(orderKey);
    }
  } catch (err) {
    logger.warn(
      { err, orderId },
      "Failed to remove IP hold entry from Redis",
    );
  }
}

// 60-second OTP resend cooldown store keyed by (email, purpose) so non-existent
// emails enforce the same cooldown without leaking whether an email is registered.
const memoryCooldowns = new Map<string, number>();

function cooldownKey(email: string, purpose: OtpPurpose): string {
  return `${KEY_PREFIX}:otp_cooldown:${purpose}:${normalizeEmail(email)}`;
}

export async function enforceOtpResendCooldown(
  email: string,
  purpose: OtpPurpose,
): Promise<void> {
  const key = cooldownKey(email, purpose);
  const ttlSeconds = Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000);
  const redis = getRedisClient();

  if (!redis) {
    const now = Date.now();
    const expiresAt = memoryCooldowns.get(key);
    if (expiresAt && expiresAt > now) {
      const retryAfter = Math.max(1, Math.ceil((expiresAt - now) / 1000));
      throw new AppError(
        429,
        "RATE_LIMITED",
        "Please wait before requesting another verification code",
        { retryAfter },
        { "Retry-After": String(retryAfter) },
      );
    }
    memoryCooldowns.set(key, now + OTP_RESEND_COOLDOWN_MS);
    return;
  }

  try {
    const acquired = await redis.set(key, "1", { nx: true, ex: ttlSeconds });
    if (acquired === null) {
      const remaining = await redis.ttl(key);
      const retryAfter = remaining > 0 ? remaining : ttlSeconds;
      throw new AppError(
        429,
        "RATE_LIMITED",
        "Please wait before requesting another verification code",
        { retryAfter },
        { "Retry-After": String(retryAfter) },
      );
    }
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    logger.error(
      { err, key: "otp_cooldown" },
      "Redis unavailable during OTP cooldown check; failing closed",
    );
    throw new AppError(
      503,
      "SERVICE_UNAVAILABLE",
      "Service temporarily unavailable. Please try again shortly.",
    );
  }
}

export async function markOtpCooldown(
  email: string,
  purpose: OtpPurpose,
): Promise<void> {
  const key = cooldownKey(email, purpose);
  const ttlSeconds = Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000);
  const redis = getRedisClient();

  if (!redis) {
    memoryCooldowns.set(key, Date.now() + OTP_RESEND_COOLDOWN_MS);
    return;
  }

  try {
    await redis.set(key, "1", { ex: ttlSeconds });
  } catch (err) {
    logger.warn({ err }, "Failed to record OTP cooldown in Redis");
  }
}
