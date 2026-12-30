import { asc, inArray, eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { paymentItems, payments } from "../db/schema";
import { internalAuth } from "../middleware/internalAuth";

// For other services only: the gateway forwards nothing under /internal.
const internalRoutes = new Hono();

const MAX_ORDERS = 200;

/** What is in these orders: names, pictures and quantities. No prices, no buyer. */
internalRoutes.get("/orders/goods", internalAuth, async (c) => {
  const ids = [...new Set((c.req.query("ids") ?? "").split(",").filter(Boolean))].slice(0, MAX_ORDERS);
  const goods: Record<string, { name: string; image: string | null; quantity: number }[]> = {};
  if (ids.length > 0) {
    const rows = await getDb()
      .select({ orderId: payments.orderId, name: paymentItems.name, image: paymentItems.image, quantity: paymentItems.quantity })
      .from(paymentItems)
      .innerJoin(payments, eq(payments.id, paymentItems.paymentId))
      .where(inArray(payments.orderId, ids))
      .orderBy(asc(payments.orderId), asc(paymentItems.position));
    for (const { orderId, ...item } of rows) (goods[orderId] ??= []).push(item);
  }
  return c.json({ success: true, data: goods });
});

export default internalRoutes;
