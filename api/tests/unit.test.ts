import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { Role } from "../src/generated/prisma/client.js";
import { normalizeIp } from "../src/lib/ip.js";
import { requireRole } from "../src/middleware/auth.js";
import { errorHandler } from "../src/middleware/error-handler.js";
import {
  createRateLimitMiddleware,
  rlRead,
  type RateLimitBackend,
} from "../src/middleware/rate-limit.js";
import { catalogueRouter } from "../src/routes/catalogue.js";
import { pricingRouter } from "../src/routes/pricing.js";
import { slotsRouter } from "../src/routes/slots.js";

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
