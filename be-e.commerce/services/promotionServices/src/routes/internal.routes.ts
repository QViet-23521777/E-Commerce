import { Hono } from "hono";
import { createLiveVoucher, setLiveVoucherActive } from "../services/promotion.service";
import { internalAuth401 } from "../middleware/internalAuth";
import { isStorableText } from "../utils/text";

// Service-to-service routes, mounted at /internal. Never exposed through the gateway.
const internalRoutes = new Hono();
internalRoutes.use("*", internalAuth401);

const isPositive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const isNonNegative = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const bad = (message: string) => ({ success: false, message });

internalRoutes.post("/live-vouchers", async (c) => {
  const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return c.json(bad("Invalid body"), 400);
  const errors: string[] = [];
  if (typeof b.sessionId !== "string" || !isStorableText(b.sessionId) || !b.sessionId.trim()) errors.push("sessionId is required");
  if (typeof b.sellerId !== "string" || !isStorableText(b.sellerId) || !b.sellerId.trim()) errors.push("sellerId is required");
  if (typeof b.active !== "boolean") errors.push("active must be a boolean");
  if (b.discountType !== "percentage" && b.discountType !== "fixed") errors.push("discountType must be either 'percentage' or 'fixed'");
  if (!isPositive(b.discountValue)) errors.push("discountValue must be a positive number");
  else if (b.discountType === "percentage" && b.discountValue > 100) errors.push("percentage discountValue cannot exceed 100");
  if (b.minOrderAmount != null && !isNonNegative(b.minOrderAmount)) errors.push("minOrderAmount must be a non-negative number");
  if (b.maxDiscountAmount != null && !isPositive(b.maxDiscountAmount)) errors.push("maxDiscountAmount must be a positive number");
  if (b.usageLimit != null && !(Number.isInteger(b.usageLimit) && (b.usageLimit as number) > 0)) errors.push("usageLimit must be a positive integer");
  if (b.code != null && (typeof b.code !== "string" || !isStorableText(b.code))) errors.push("code is invalid");
  if (errors.length > 0) return c.json(bad(errors.join(", ")), 400);
  try {
    const data = await createLiveVoucher({
      sessionId: b.sessionId as string,
      sellerId: b.sellerId as string,
      active: b.active as boolean,
      discountType: b.discountType as "percentage" | "fixed",
      discountValue: b.discountValue as number,
      minOrderAmount: (b.minOrderAmount as number | null | undefined) ?? undefined,
      maxDiscountAmount: b.maxDiscountAmount as number | null | undefined,
      usageLimit: b.usageLimit as number | null | undefined,
      code: (b.code as string | null | undefined) ?? undefined,
    });
    return c.json({ success: true, data }, 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create voucher";
    return c.json(bad(message), message.includes("duplicate key") ? 409 : 400);
  }
});

// 200 even when the session has no voucher, so the caller can mark the session as synced.
internalRoutes.post("/live-vouchers/:sessionId/active", async (c) => {
  const b = (await c.req.json().catch(() => null)) as { active?: unknown } | null;
  if (!b || typeof b.active !== "boolean") return c.json(bad("active must be a boolean"), 400);
  const sessionId = c.req.param("sessionId") ?? "";
  if (!isStorableText(sessionId)) return c.json({ success: true, data: { updated: 0 } });
  try {
    return c.json({ success: true, data: await setLiveVoucherActive(sessionId, b.active) });
  } catch (error) {
    return c.json(bad(error instanceof Error ? error.message : "Failed to update voucher"), 400);
  }
});

export default internalRoutes;
