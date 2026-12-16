import { Context } from "hono";
import {
  advanceFulfillment,
  cancelOrder,
  CARRIER_TOO_LATE,
  checkoutWithWallet,
  createMomoPaymentSession,
  createVnpayPaymentSession,
  getPaymentForUser,
  listOrdersForBuyer,
  listOrdersForSeller,
  processMomoIpn,
  processVnpayCallback,
} from "../services/payment.service";
import { TRACKING_UNAVAILABLE } from "../services/tracking.client";

export const createMomoPaymentController = async (c: Context) => {
  try {
    const user = c.get("user") as { id: string };
    const body = c.get("validatedBody") as {
      amount?: number;
      orderInfo?: string;
      redirectUrl?: string;
      extraData?: string;
      lang?: string;
      items?: Array<{ productId: string; quantity: number }>;
    };
    const payment = await createMomoPaymentSession(user.id, body);

    return c.json({ success: true, data: payment }, 201);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create payment";
    return c.json({ success: false, message }, 400);
  }
};

export const momoIpnController = async (c: Context) => {
  try {
    // Mock mode has no MoMo signature to check, so the buyer must be signed in
    // and own the order. A real callback carries no user, only its signature.
    const mock = process.env.MOMO_MOCK === "true";
    const userId = c.req.header("x-user-id");
    if (mock && !userId) {
      return c.json({ success: false, message: "Unauthorized" }, 401);
    }
    const body = await c.req.json();
    await processMomoIpn(body, mock ? userId : undefined);
    return new Response(null, { status: 204 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to process IPN";
    return c.json({ success: false, message }, 400);
  }
};

export const createVnpayPaymentController = async (c: Context) => {
  try {
    const user = c.get("user") as { id: string };
    const body = c.get("validatedBody") as {
      amount?: number;
      orderInfo?: string;
      redirectUrl?: string;
      extraData?: string;
      lang?: string;
      items?: Array<{ productId: string; quantity: number }>;
    };
    const ipAddr =
      (c.req.header("x-forwarded-for")?.split(",")[0].trim() || "127.0.0.1")
        .replace(/^::ffff:/, "");
    const payment = await createVnpayPaymentSession(user.id, body, ipAddr);

    return c.json({ success: true, data: payment }, 201);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create payment";
    return c.json({ success: false, message }, 400);
  }
};

// VNPay calls this server-to-server (GET + query) and expects HTTP 200 with
// { RspCode, Message } — any other shape makes it retry.
export const vnpayIpnController = async (c: Context) => {
  try {
    const { RspCode, Message } = await processVnpayCallback(c.req.query());
    return c.json({ RspCode, Message });
  } catch (error) {
    console.log("[vnpayIpnController] error", error);
    return c.json({ RspCode: "99", Message: "Unknown error" });
  }
};

// The storefront forwards VNPay's return query here to confirm/display the
// result. Signed by VNPay, so it may confirm the order if the IPN hasn't yet.
export const vnpayReturnController = async (c: Context) => {
  try {
    const result = await processVnpayCallback(c.req.query());
    if (!["00", "02"].includes(result.RspCode)) {
      return c.json(
        { success: false, code: result.RspCode, message: result.Message },
        400,
      );
    }

    return c.json({ success: true, data: result.payment });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to verify VNPay return";
    return c.json({ success: false, message }, 400);
  }
};

export const walletCheckoutController = async (c: Context) => {
  try {
    const user = c.get("user") as { id: string };
    const body = c.get("validatedBody") as {
      amount?: number;
      orderInfo?: string;
      items?: Array<{ productId: string; quantity: number }>;
    };
    const payment = await checkoutWithWallet(user.id, body);

    return c.json({ success: true, data: payment }, 201);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to checkout";
    const status = message === "Insufficient balance" ? 402 : 400;
    return c.json({ success: false, message }, status);
  }
};

export const getPaymentStatusController = async (c: Context) => {
  try {
    const user = c.get("user") as { id: string };
    const orderId = c.req.param("orderId");
    if (!orderId) {
      return c.json({ success: false, message: "orderId is required" }, 400);
    }
    const payment = await getPaymentForUser(orderId, user.id);

    return c.json({ success: true, data: payment });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to get payment";
    const status = message === "Payment not found" ? 404 : 400;
    return c.json({ success: false, message }, status);
  }
};

export const listMyOrdersController = async (c: Context) => {
  try {
    const user = c.get("user") as { id: string };
    const status = c.req.query("status") || undefined;
    const limit = c.req.query("limit");
    const orders = await listOrdersForBuyer(user.id, {
      status,
      limit: limit ? Number(limit) : undefined,
    });

    return c.json({ success: true, data: orders });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to list orders";
    return c.json({ success: false, message }, 400);
  }
};

export const listSellerOrdersController = async (c: Context) => {
  try {
    const user = c.get("user") as { id: string };
    const status = c.req.query("status") || undefined;
    const orders = await listOrdersForSeller(user.id, { status });

    return c.json({ success: true, data: orders });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to list seller orders";
    return c.json({ success: false, message }, 400);
  }
};

export const advanceFulfillmentController = async (c: Context) => {
  try {
    const user = c.get("user") as { id: string };
    const orderId = c.req.param("orderId");
    if (!orderId) {
      return c.json({ success: false, message: "orderId is required" }, 400);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      action?: "confirm" | "ship" | "deliver";
      trackingNo?: string;
    };

    if (!body.action) {
      return c.json({ success: false, message: "action is required" }, 400);
    }

    // Postgres text rejects NUL; a non-string would be stored as-is.
    if (
      body.trackingNo !== undefined &&
      body.trackingNo !== null &&
      (typeof body.trackingNo !== "string" || body.trackingNo.includes("\u0000"))
    ) {
      return c.json(
        { success: false, message: "trackingNo must be a string without NUL" },
        400,
      );
    }

    const order = await advanceFulfillment(
      orderId,
      user.id,
      body.action,
      body.trackingNo,
    );

    return c.json({ success: true, data: order });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to update order";
    return c.json({ success: false, message }, orderErrorStatus(message));
  }
};

// Another request holds the order's row lock → 409, retryable.
const orderErrorStatus = (message: string) =>
  message === "Payment not found"
    ? 404
    : message === "Order is busy, retry" || message === CARRIER_TOO_LATE
      ? 409
      : message === TRACKING_UNAVAILABLE
        ? 503
        : 400;

export const cancelOrderController = async (c: Context) => {
  try {
    const user = c.get("user") as { id: string };
    const orderId = c.req.param("orderId");
    if (!orderId) {
      return c.json({ success: false, message: "orderId is required" }, 400);
    }
    const order = await cancelOrder(orderId, user.id);

    return c.json({ success: true, data: order });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to cancel order";
    return c.json({ success: false, message }, orderErrorStatus(message));
  }
};
