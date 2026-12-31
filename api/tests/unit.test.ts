import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { Role } from "../src/generated/prisma/client.js";
import { normalizeIp } from "../src/lib/ip.js";
import { normalizePhone } from "../src/lib/phone.js";
import { requireRole } from "../src/middleware/auth.js";
import { errorHandler } from "../src/middleware/error-handler.js";
import {
  createRateLimitMiddleware,
  rlAuth,
  rlHold,
  rlRead,
  type RateLimitBackend,
} from "../src/middleware/rate-limit.js";
import { catalogueRouter } from "../src/routes/catalogue.js";
import { ordersRouter } from "../src/routes/orders.js";
import { pricingRouter } from "../src/routes/pricing.js";
import { slotsRouter } from "../src/routes/slots.js";
import { generateOrderNumber } from "../src/services/orders.js";

describe("IP normalization", () => {
  it("normalizes IPv4 and IPv4-mapped IPv6 addresses", () => {
    expect(normalizeIp("203.0.113.42")).toBe("203.0.113.42");
    expect(normalizeIp("203.0.113.42:54321")).toBe("203.0.113.42");
    expect(normalizeIp("::ffff:203.0.113.42")).toBe("203.0.113.42");
  });

  it("collapses IPv6 addresses into the same /64 prefix", () => {
    const a = normalizeIp("2001:db8:abcd:0012::1");
    const b = normalizeIp("2001:0db8:abcd:12:ffff:9999:8888:7777");
    const c = normalizeIp("2001:db8:abcd:0013::1");

    expect(a).toBe("2001:0db8:abcd:0012::/64");
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });
});

describe("Rate limiter fail-open and fail-closed behavior", () => {
  const brokenBackend: RateLimitBackend = {
    async limit() {
      throw new Error("Redis connection refused");
    },
  };

  it("fails closed with 503 when Redis is unreachable on protected routes", async () => {
    const app = express();
    app.get(
      "/protected",
      createRateLimitMiddleware({
        name: "test_closed",
        failMode: "closed",
        rules: [{ backend: brokenBackend, keyFn: () => "key" }],
      }),
      (_req, res) => res.json({ data: { ok: true } }),
    );

    const res = await request(app).get("/protected");
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("SERVICE_UNAVAILABLE");
  });

  it("fails open when Redis is unreachable on public read routes", async () => {
    const app = express();
    app.get(
      "/public",
      createRateLimitMiddleware({
        name: "test_open",
        failMode: "open",
        rules: [{ backend: brokenBackend, keyFn: () => "key" }],
      }),
      (_req, res) => res.json({ data: { ok: true } }),
    );

    const res = await request(app).get("/public");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { ok: true } });
  });

  it("attaches rlRead to all four public catalogue routes", () => {
    const expectedPaths = [
      "/categories",
      "/products",
      "/products/:slug",
      "/delivery-zones",
    ];

    const stack = catalogueRouter.stack as Array<{
      route?: {
        path?: string;
        stack: Array<{ handle: unknown }>;
      };
    }>;

    for (const expectedPath of expectedPaths) {
      const layer = stack.find((entry) => entry.route?.path === expectedPath);
      expect(layer, `Expected catalogue route ${expectedPath}`).toBeDefined();
      const handlers = layer?.route?.stack.map((s) => s.handle) ?? [];
      expect(
        handlers,
        `Expected rlRead middleware on ${expectedPath}`,
      ).toContain(rlRead);
    }
  });

  it("attaches rlRead to pricing preview and slots availability routes", () => {
    const checkRouter = (
      router: typeof pricingRouter,
      expectedPath: string,
    ) => {
      const stack = router.stack as Array<{
        route?: {
          path?: string;
          stack: Array<{ handle: unknown }>;
        };
      }>;
      const layer = stack.find((entry) => entry.route?.path === expectedPath);
      expect(layer, `Expected route ${expectedPath}`).toBeDefined();
      const handlers = layer?.route?.stack.map((s) => s.handle) ?? [];
      expect(
        handlers,
        `Expected rlRead middleware on ${expectedPath}`,
      ).toContain(rlRead);
    };

    checkRouter(pricingRouter, "/preview");
    checkRouter(slotsRouter, "/availability");
  });

  it("attaches rlHold to POST /orders and rlAuth to GET /orders/track", () => {
    const stack = ordersRouter.stack as Array<{
      route?: {
        path?: string;
        methods?: Record<string, boolean>;
        stack: Array<{ handle: unknown }>;
      };
    }>;

    const createLayer = stack.find(
      (entry) => entry.route?.path === "/" && entry.route.methods?.post,
    );
    expect(createLayer).toBeDefined();
    expect(createLayer?.route?.stack.map((s) => s.handle)).toContain(rlHold);

    const trackLayer = stack.find(
      (entry) => entry.route?.path === "/track" && entry.route.methods?.get,
    );
    expect(trackLayer).toBeDefined();
    expect(trackLayer?.route?.stack.map((s) => s.handle)).toContain(rlAuth);
  });
});

describe("Phone normalisation and order number formatting", () => {
  it("normalises Nigerian local, 234, +234, and other valid international numbers, and rejects junk", () => {
    expect(normalizePhone("08031234567")).toBe("+2348031234567");
    expect(normalizePhone("0803-123-4567")).toBe("+2348031234567");
    expect(normalizePhone("2348031234567")).toBe("+2348031234567");
    expect(normalizePhone("+2348031234567")).toBe("+2348031234567");
    expect(normalizePhone("+234 803 123 4567")).toBe("+2348031234567");
    expect(normalizePhone("+447700900123")).toBe("+447700900123");
    expect(normalizePhone("+14155552671")).toBe("+14155552671");

    for (const invalid of [
      "",
      "   ",
      "not-a-phone",
      "0803123456", // 10 digits
      "080312345678", // 12 digits
      "8031234567", // missing prefix
      "+23408031234567", // leading 0 after +234
      "+234803123", // too short Nigerian
      "+123", // too short international
      "002348031234567", // 00 prefix not allowed
    ]) {
      expect(() => normalizePhone(invalid), `Expected "${invalid}" to fail`).toThrow(
        expect.objectContaining({ statusCode: 400, code: "VALIDATION_ERROR" }),
      );
    }
  });

  it("formats order numbers as SM-YYMMDD-XXXX in Lagos date with no look-alike characters", () => {
    // 2027-01-05T23:30:00Z is 2027-01-06 00:30 WAT (Lagos date = 270106)
    const lagosNextDay = new Date("2027-01-05T23:30:00.000Z");
    for (let i = 0; i < 30; i += 1) {
      const num = generateOrderNumber(lagosNextDay);
      expect(num).toMatch(/^SM-270106-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
      expect(num.slice(-4)).not.toMatch(/[01IO]/);
    }
  });
});

describe("requireRole guard", () => {
  function buildApp(role: Role) {
    const app = express();
    app.use((req, _res, next) => {
      req.user = {
        id: "user_test_1",
        name: "Test User",
        email: "role-test@example.com",
        phone: null,
        role,
        emailVerified: true,
        createdAt: new Date(),
      };
      next();
    });
    app.get("/owner-only", requireRole(Role.OWNER), (_req, res) => {
      res.status(200).json({ data: { ok: true } });
    });
    app.use(errorHandler);
    return app;
  }

  it("rejects a CUSTOMER on an OWNER route with 403 FORBIDDEN", async () => {
    const res = await request(buildApp(Role.CUSTOMER)).get("/owner-only");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("allows an OWNER on an OWNER route", async () => {
    const res = await request(buildApp(Role.OWNER)).get("/owner-only");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { ok: true } });
  });
});
