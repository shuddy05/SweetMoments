import { Router } from "express";
import { getClientIp } from "../lib/ip.js";
import {
  optionalAuth,
  requireAuth,
  resolveOrderCaller,
} from "../middleware/auth.js";
import { AppError } from "../middleware/error-handler.js";
import { rlAuth, rlHold } from "../middleware/rate-limit.js";
import {
  cancelOrderForCaller,
  createOrder,
  createOrderSchema,
  getOrderForCaller,
  listCustomerOrders,
  listOrdersQuerySchema,
  orderIdParamSchema,
  trackOrder,
  trackOrderQuerySchema,
} from "../services/orders.js";

export const ordersRouter = Router();

ordersRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

ordersRouter.post("/", rlHold, optionalAuth, async (req, res) => {
  const input = createOrderSchema.parse(req.body);
  const order = await createOrder(input, {
    clientIp: getClientIp(req),
    userId: req.user?.id ?? null,
  });

  res.status(201).json({ data: order });
});

ordersRouter.get("/", requireAuth, async (req, res) => {
  if (!req.user) {
    throw new AppError(401, "UNAUTHENTICATED", "Authentication required");
  }

  const query = listOrdersQuerySchema.parse(req.query);
  const { items, meta } = await listCustomerOrders(
    req.user.id,
    query.page,
    query.pageSize,
  );

  res.status(200).json({ data: items, meta });
});

// Must be registered before /:id so "track" is never matched as an order ID
ordersRouter.get("/track", rlAuth, async (req, res) => {
  const query = trackOrderQuerySchema.parse(req.query);
  const tracking = await trackOrder(query.orderNumber, query.email);
  res.status(200).json({ data: tracking });
});

ordersRouter.get("/:id", async (req, res) => {
  const { id } = orderIdParamSchema.parse(req.params);
  const caller = await resolveOrderCaller(req);
  const order = await getOrderForCaller(id, caller);
  res.status(200).json({ data: order });
});

ordersRouter.post("/:id/cancel", async (req, res) => {
  const { id } = orderIdParamSchema.parse(req.params);
  const caller = await resolveOrderCaller(req);
  const order = await cancelOrderForCaller(id, caller);
  res.status(200).json({ data: order });
});
