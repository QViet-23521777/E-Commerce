import crypto from "crypto";
import {
  createMomoPayment,
  getMomoPartnerCode,
  PaymentGatewayError,
  verifyMomoIpnSignature,
} from "./momo.service";
import {
  createVnpayPaymentUrl,
  verifyVnpaySignature,
  VNPAY_PARTNER_CODE,
} from "./vnpay.service";
import {
  clampLimit,
  creditWallet,
  debitWallet,
  earnPoints,
  findWallet,
  pointsForAmount,
} from "./wallet.service";
import { and, eq, isNull, lt, ne, or, SQL, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { guardDb, hasNul, isLockTimeout, rethrowDb } from "../db/pgErrors";
import { FulfillmentStatus, outbox, paymentItems, payments } from "../db/schema";
import {
  findPayment,
  insertPayment,
  listPayments,
  loadDoc,
  PaymentDoc,
  PaymentGateway,
  updatePayment,
} from "./payment.store";
import { cancelShipment, TRACKING_UNAVAILABLE } from "./tracking.client";

type CreatePaymentItemInput = {
  productId: string;
  quantity: number;
};

type ShippingAddressInput = {
  fullName?: string;
  phone?: string;
  line1?: string;
  city?: string;
  zip?: string;
  lat?: number;
  lng?: number;
};

type CreatePaymentInput = {
  amount?: number;
  orderInfo?: string;
  redirectUrl?: string;
  extraData?: string;
  lang?: string;
  items?: CreatePaymentItemInput[];
  shippingAddress?: ShippingAddressInput;
  shippingMethod?: string;
};

type ProductSnapshot = {
  _id: string;
  name: string;
  quantity: number;
  sellerId?: string;
  productId: {
    _id?: string;
    price: number;
    // Sale percentage; the storefront charges Math.round(price * (1 - sale/100)).
    sale?: number;
    name: string;
    imageUrl?: string;
  };
};

const PRODUCT_SERVICE_URL =
  process.env.PRODUCT_SERVICE_URL || "http://localhost:3003";

const ACTIVITY_SERVICE_URL =
  process.env.ACTIVITY_SERVICE_URL || "http://localhost:3004";

const createOrderId = (): string => crypto.randomUUID();
const createRequestId = (): string => crypto.randomUUID();

// Order items call the LISTING id `productId`; browsing history and the
// recommendations speak catalogue ids, so that is what gets recorded.
const recordBuyActivities = async (
  userId: string,
  items: { catalogProductId?: string | null }[],
) => {
  const productIds = items.flatMap((item) => item.catalogProductId || []);
  try {
    await Promise.all(
      productIds.map((productId) =>
        fetch(`${ACTIVITY_SERVICE_URL}/api/activities`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId,
            activity: "buy",
            productId,
          }),
        }),
      ),
    );
    console.log("[recordBuyActivities] recorded", {
      userId,
      count: productIds.length,
    });
  } catch (err) {
    // Không throw — activity là non-critical
    console.warn("[recordBuyActivities] failed, skipping", err);
  }
};

const fetchInventory = async (productId: string): Promise<ProductSnapshot> => {
  const response = await fetch(
    `${PRODUCT_SERVICE_URL.replace(/\/$/, "")}/api/inventory/${productId}`,
  );

  const data = (await response.json()) as {
    success?: boolean;
    data?: ProductSnapshot;
    message?: string;
  };

  console.log("[fetchInventory]", {
    status: response.status,
    ok: response.ok,
    success: data.success,
    message: data.message,
    hasData: !!data.data,
  });

  if (!response.ok || !data.success || !data.data) {
    throw new Error(data.message || `Unable to fetch product ${productId}`);
  }

  return data.data;
};

// inventory-service runs each statement with statement_timeout 10 s and
// lock_timeout 5 s, so a buy/batch can still commit after 5 s. Waiting less
// than that would report a failed order whose stock was in fact deducted.
export const INVENTORY_TIMEOUT_MS = 20000;

export const fetchWithTimeout = async (
  url: string,
  init: RequestInit,
  ms = INVENTORY_TIMEOUT_MS,
): Promise<Response> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const buyInventoryByList = async (
  items: { inventoryId: string; quantity: number }[],
) => {
  console.log(
    "[buyInventoryByList] url:",
    `${PRODUCT_SERVICE_URL}/api/inventory/buy/batch`,
  );
  console.log("[buyInventoryByList] items:", JSON.stringify(items, null, 2));

  try {
    const response = await fetchWithTimeout(
      `${PRODUCT_SERVICE_URL}/api/inventory/buy/batch`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      },
    );

    const data = (await response.json()) as { message?: string };

    console.log("[buyInventoryByList] response:", {
      status: response.status,
      ok: response.ok,
      data,
    });

    if (!response.ok) {
      throw new Error(data.message || "Failed to buy inventory");
    }

    return data;
  } catch (error) {
    console.log("[buyInventoryByList] error:", error);
    throw error;
  }
};

const restoreInventoryByList = async (
  items: { inventoryId: string; quantity: number }[],
) => {
  const response = await fetchWithTimeout(
    `${PRODUCT_SERVICE_URL}/api/inventory/restore/batch`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    },
  );

  if (!response.ok) {
    throw new Error("Failed to restore inventory");
  }

  return response.json();
};

// Same rounding as the storefront (fe-e.commerce/lib/products.ts toUIProduct),
// so order lines match what the buyer saw and paid. Was the list price, which
// made line totals exceed the amount actually charged.
export const salePrice = (price: unknown, sale: unknown): number => {
  const p = Number(price) || 0;
  const pct = Math.min(Math.max(Number(sale) || 0, 0), 100);
  return pct > 0 ? Math.round(p * (1 - pct / 100)) : p;
};

const resolveItemsAndAmount = async (payload: CreatePaymentInput) => {
  console.log(
    "[resolveItemsAndAmount] payload:",
    JSON.stringify(payload, null, 2),
  );

  if (!payload.items || payload.items.length === 0) {
    if (payload.amount === undefined) {
      throw new Error("amount is required when items are not provided");
    }
    return { amount: Number(payload.amount), items: [] };
  }

  const inventory = await Promise.all(
    payload.items.map((item) => fetchInventory(item.productId)),
  );

  const items = payload.items.map((item, index) => {
    const goods = inventory[index];
    // The catalog product was deleted (inventory answers productId: null):
    // used to crash on `.price` with a TypeError (I3).
    if (!goods?.productId) {
      throw new Error("Product not found");
    }
    const unitPrice = salePrice(goods.productId.price, goods.productId.sale);
    const totalPrice = unitPrice * item.quantity;

    console.log(`[resolveItemsAndAmount] item[${index}]`, {
      goods,
      unitPrice,
      totalPrice,
    });

    return {
      productId: goods._id,
      name: goods.name,
      quantity: item.quantity,
      unitPrice,
      totalPrice,
      sellerId: goods.sellerId ? String(goods.sellerId) : null,
      image: goods.productId?.imageUrl ?? null,
      catalogProductId: goods.productId?._id
        ? String(goods.productId._id)
        : null,
    };
  });

  const computed = items.reduce((sum, item) => sum + item.totalPrice, 0);

  // The charged amount can legitimately differ from the bare item subtotal:
  // shipping and coupon discounts live in the storefront, not in inventory, so
  // the backend can't recompute them. Trust the caller's `amount` as the charge
  // when provided, while still keeping the resolved line items for seller
  // attribution + stock deduction. Fall back to the item subtotal otherwise.
  // (This lets a real, fully-priced order also be seller-attributed instead of
  // forcing an amount-only checkout that records no items.)
  const amount = payload.amount !== undefined ? Number(payload.amount) : computed;

  console.log("[resolveItemsAndAmount] amount:", {
    charged: amount,
    itemSubtotal: computed,
  });

  return { amount, items };
};

const buildExtraData = (
  paymentId: string,
  userId: string,
  extraData?: string,
): string => {
  return Buffer.from(
    JSON.stringify({
      paymentId,
      userId,
      extraData: extraData || null,
    }),
  ).toString("base64");
};

// Response giữ nguyên các key cũ (partnerCode, requestId, transId, resultCode
// dạng số) để client không phải đổi; dữ liệu thật nằm trong `gateway`.
const LEGACY_PARTNER_CODE: Record<string, string> = {
  vnpay: VNPAY_PARTNER_CODE,
  wallet: "WALLET",
};

const toNumberOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const normalizePaymentResponse = (payment: any) => ({
  id: payment.id,
  orderId: payment.orderId,
  requestId: payment.gateway?.meta?.requestId ?? payment.orderId,
  userId: payment.userId,
  provider: payment.provider,
  partnerCode:
    LEGACY_PARTNER_CODE[payment.provider] ??
    payment.gateway?.meta?.partnerCode ??
    null,
  amount: payment.amount,
  status: payment.status,
  fulfillmentStatus: payment.fulfillmentStatus,
  orderInfo: payment.orderInfo,
  shippingAddress: payment.shippingAddress,
  shippingMethod: payment.shippingMethod,
  trackingNo: payment.trackingNo,
  payUrl: payment.gateway?.payUrl ?? null,
  deeplink: payment.gateway?.deeplink ?? null,
  qrCodeUrl: payment.gateway?.qrCodeUrl ?? null,
  resultCode: toNumberOrNull(payment.gateway?.resultCode),
  message: payment.gateway?.message ?? null,
  transId: toNumberOrNull(payment.gateway?.transactionId),
  items: payment.items,
  createdAt: payment.createdAt,
  updatedAt: payment.updatedAt,
  paidAt: payment.paidAt,
  failedAt: payment.failedAt,
  cancelledAt: payment.cancelledAt,
  refundedAt: payment.refundedAt,
});

// Normalize an order for a specific seller — project only that seller's items
// and compute a per-seller subtotal so a multi-seller order surfaces only the
// relevant lines to each shop.
const normalizeSellerOrder = (payment: any, sellerId: string) => {
  const base = normalizePaymentResponse(payment);
  const sellerItems = (payment.items || []).filter(
    (i: { sellerId?: string | null }) => String(i.sellerId) === String(sellerId),
  );
  const sellerSubtotal = sellerItems.reduce(
    (sum: number, i: { totalPrice: number }) => sum + (i.totalPrice || 0),
    0,
  );
  return { ...base, items: sellerItems, sellerSubtotal };
};

const stockLines = (payment: PaymentDoc) =>
  payment.items.map((item) => ({ inventoryId: item.productId, quantity: item.quantity }));

// Shared by every gateway's success callback:
// (1) trừ tồn kho qua HTTP (khác database, không gom vào transaction được);
// (2) một transaction: cộng điểm (idempotent qua pointsAwarded) + đánh dấu paid;
// (3) transaction lỗi → trả lại kho rồi ném lỗi, để caller nhả claim và callback
//     gửi lại không trừ kho hai lần. Activity chỉ ghi khi đơn đã paid.
const applyPaymentSuccess = async (
  payment: PaymentDoc,
  gatewayPatch: Partial<PaymentGateway>,
): Promise<PaymentDoc> => {
  const stock = stockLines(payment);
  if (stock.length > 0) {
    await buyInventoryByList(stock);
  }

  let updated: PaymentDoc;
  try {
    updated = await getDb().transaction(async (tx) => {
      // Award loyalty points for purchases only. A re-fired callback sees
      // pointsAwarded already set and skips.
      let pointsAwarded = payment.pointsAwarded;
      if (payment.items.length > 0 && !pointsAwarded) {
        const earned = pointsForAmount(payment.amount);
        if (earned > 0) {
          await earnPoints(payment.userId, earned, payment.orderId, tx);
          pointsAwarded = earned;
        }
      }
      const paid = await updatePayment(tx, payment.id, {
        status: "paid",
        fulfillmentStatus: "to_confirm",
        paidAt: sql`now()`,
        failedAt: null,
        pointsAwarded,
        gateway: gatewayPatch,
      });
      await notifyOrderPlaced(tx, paid);
      return paid;
    });
  } catch (error) {
    // Y5 (accepted, spec §5): if COMMIT actually succeeded but the client only
    // saw a dropped connection, stock is restored for an order that is paid.
    if (stock.length > 0) {
      try {
        await restoreInventoryByList(stock);
      } catch (restoreError) {
        // Do not hide the original error behind the compensation failure.
        console.error("[applyPaymentSuccess] stock restore failed", restoreError);
      }
    }
    throw error;
  }

  if (stock.length > 0) {
    await recordBuyActivities(payment.userId, payment.items);
  }
  return updated;
};

// Claim nguyên tử cho callback của cổng (IPN/return): chỉ callback đầu tiên
// thấy callbackPayload còn NULL mới được xử lý, nên chỉ một lần trừ kho.
// Trả về null nếu đơn đã được callback khác xử lý.
// Mongo: findOneAndUpdate({ _id, status: "pending", "gateway.callbackPayload": null }, { $set })
export const claimCallback = async (
  paymentId: string,
  payload: unknown,
): Promise<PaymentDoc | null> => {
  try {
    const [row] = await getDb()
      .update(payments)
      .set({ gwCallbackPayload: payload, gwCallbackAt: sql`now()`, updatedAt: sql`now()` })
      .where(
        and(
          eq(payments.id, paymentId),
          eq(payments.status, "pending"),
          // A cancelled order is not revived by a late success callback.
          ne(payments.fulfillmentStatus, "cancelled"),
          // A claim left behind (its release failed, e.g. DB outage) goes stale:
          // one callback takes at most ~30 s (20 s HTTP + 10 s statement).
          or(
            isNull(payments.gwCallbackPayload),
            lt(payments.gwCallbackAt, sql`now() - interval '2 minutes'`),
          ),
        ),
      )
      .returning();
    return row ? loadDoc(getDb(), row) : null;
  } catch (error) {
    if (isLockTimeout(error)) throw new Error("Order is busy, retry");
    return rethrowDb(error);
  }
};

// After a lost claim: true when the order is still pending and not cancelled,
// i.e. another callback holds the claim and the outcome is not settled yet.
const isStillAwaitingCallback = async (paymentId: string) => {
  const current = await findPayment({ id: paymentId });
  return !!current && current.status === "pending" && current.fulfillmentStatus !== "cancelled";
};

// Nhả claim khi xử lý lỗi, để cổng gửi lại callback có thể xử lý tiếp.
// Mongo: updateOne({ _id }, { $set: { "gateway.callbackPayload": null, … } })
const releaseCallback = (paymentId: string) =>
  getDb()
    .update(payments)
    .set({ gwCallbackPayload: null, gwCallbackAt: null, updatedAt: sql`now()` })
    .where(eq(payments.id, paymentId));

// ==================== MOMO ====================

export const createMomoPaymentSession = guardDb(async (
  userId: string,
  payload: CreatePaymentInput,
) => {
  console.log("[createMomoPaymentSession] start", { userId, payload });

  const orderId = createOrderId();
  const requestId = createRequestId();
  const orderInfo =
    payload.orderInfo?.trim() || "Thanh toan don hang MiniSupermarket";
  const redirectUrl =
    payload.redirectUrl?.trim() ||
    process.env.MOMO_REDIRECT_URL ||
    "http://localhost:3001";
  const ipnUrl =
    process.env.MOMO_IPN_URL || "http://localhost:3000/api/payments/momo/ipn";
  const lang = payload.lang || process.env.MOMO_LANG || "vi";
  const requestType = process.env.MOMO_REQUEST_TYPE || "captureWallet";
  const autoCapture = process.env.MOMO_AUTO_CAPTURE !== "false";

  const { amount, items } = await resolveItemsAndAmount(payload);
  console.log("[createMomoPaymentSession] resolvedItems", { amount, items });

  // Tạo payment record, chưa trừ tồn kho — sẽ trừ khi IPN confirm paid
  // Mongo: PaymentModel.create({...})
  console.log("[createMomoPaymentSession] creating payment record...");
  const partnerCode = getMomoPartnerCode();
  const payment = await insertPayment(getDb(), {
    userId,
    provider: "momo",
    orderId,
    amount,
    orderInfo,
    status: "pending",
    fulfillmentStatus: "to_confirm",
    shippingAddress: payload.shippingAddress || null,
    shippingMethod: payload.shippingMethod || null,
    items,
    gateway: { returnUrl: redirectUrl },
  });
  console.log("[createMomoPaymentSession] payment record created", {
    paymentId: payment.id,
  });

  const extraData = buildExtraData(payment.id, userId, payload.extraData);
  const meta = {
    partnerCode,
    requestId,
    requestType,
    ipnUrl,
    extraData,
  };

  try {
    console.log("[createMomoPaymentSession] calling MoMo API...");

    let momoResponse: Awaited<ReturnType<typeof createMomoPayment>>;

    if (process.env.MOMO_MOCK === "true") {
      console.log("[createMomoPaymentSession] MOCK mode");
      momoResponse = {
        resultCode: 0,
        message: "Thành công", // i18n-ignore mock MoMo reply, stored in gateway.message only
        payUrl: `https://test-payment.momo.vn/mock?orderId=${orderId}`,
        deeplink: `momo://mock?orderId=${orderId}`,
        qrCodeUrl: `https://test-payment.momo.vn/mock/qr?orderId=${orderId}`,
      };
    } else {
      momoResponse = await createMomoPayment({
        requestId,
        orderId,
        amount,
        orderInfo,
        redirectUrl,
        ipnUrl,
        extraData,
        lang,
        requestType,
        autoCapture,
      });
    }

    console.log("[createMomoPaymentSession] MoMo response", momoResponse);

    const gateway: Partial<PaymentGateway> = {
      meta,
      createRequest: {
        requestId,
        orderId,
        amount,
        orderInfo,
        redirectUrl,
        ipnUrl,
        extraData,
        lang,
        requestType,
        autoCapture,
      },
      createResponse: momoResponse as Record<string, unknown>,
      payUrl: typeof momoResponse.payUrl === "string" ? momoResponse.payUrl : null,
      deeplink: typeof momoResponse.deeplink === "string" ? momoResponse.deeplink : null,
      qrCodeUrl: typeof momoResponse.qrCodeUrl === "string" ? momoResponse.qrCodeUrl : null,
      resultCode: typeof momoResponse.resultCode === "number" ? String(momoResponse.resultCode) : null,
      message: typeof momoResponse.message === "string" ? momoResponse.message : null,
    };

    const rejected = gateway.resultCode !== null && gateway.resultCode !== "0";
    if (rejected) {
      console.log("[createMomoPaymentSession] MoMo rejected", {
        resultCode: gateway.resultCode,
      });
    } else {
      console.log("[createMomoPaymentSession] MoMo accepted, waiting for IPN", {
        payUrl: gateway.payUrl,
      });
    }

    // Mongo: payment.save()
    const saved = await updatePayment(getDb(), payment.id, {
      gateway,
      ...(rejected ? { status: "failed" as const, failedAt: sql`now()` } : {}),
    });
    return normalizePaymentResponse(saved);
  } catch (error) {
    console.log("[createMomoPaymentSession] error", error);
    await updatePayment(getDb(), payment.id, {
      status: "failed",
      failedAt: sql`now()`,
      gateway: {
        meta,
        message:
          error instanceof PaymentGatewayError
            ? error.originalMessage
            : error instanceof Error
              ? error.message
              : "Failed to create MoMo payment",
      },
    });
    throw error;
  }
});

// The callback payload is stored as jsonb, which rejects NUL (22P05) — that
// would fail the claim with a database error instead of a clean answer (Y6).
// JSON.stringify writes NUL as the 6-character escape "\u0000".
const carriesNul = (payload: unknown) => JSON.stringify(payload).includes("\\u0000");

/** `ownerId`: when given, only that buyer's order may be confirmed (mock mode). */
export const processMomoIpn = guardDb(async (payload: any, ownerId?: string) => {
  if (!payload || typeof payload !== "object" || carriesNul(payload)) {
    throw new Error("Invalid IPN payload");
  }

  // In mock mode there is no real MoMo to produce an HMAC signature, so the
  // sandbox/return flow confirms the order by posting a synthetic IPN. Skip the
  // signature check there; the orderId + amount + partnerCode checks below still
  // guard against confirming an unrelated or tampered order.
  if (process.env.MOMO_MOCK !== "true" && !verifyMomoIpnSignature(payload)) {
    throw new Error("Invalid MoMo IPN signature");
  }

  // Mongo: PaymentModel.findOne({ orderId, provider: "momo" })
  const existing =
    typeof payload.orderId === "string"
      ? await findPayment({ orderId: payload.orderId, provider: "momo" })
      : null;
  if (!existing || (ownerId !== undefined && existing.userId !== ownerId)) {
    throw new Error("Payment not found");
  }

  if (payload.partnerCode !== existing.gateway?.meta?.partnerCode) {
    throw new Error("Partner code mismatch");
  }

  if (Number(payload.amount) !== existing.amount) {
    throw new Error("Payment amount mismatch");
  }

  // IPN gửi lại khi đơn đã xử lý → bỏ qua, không trừ kho lần nữa
  const payment = await claimCallback(existing.id, payload);
  if (!payment) {
    // Still pending = another callback holds the claim right now. Answer an
    // error (400) so MoMo retries; a 204 would make it stop for good.
    if (await isStillAwaitingCallback(existing.id)) {
      throw new Error("Order is busy, retry");
    }
    return (await findPayment({ id: existing.id })) ?? existing;
  }

  const gatewayPatch: Partial<PaymentGateway> = {
    resultCode: String(payload.resultCode),
    message: String(payload.message || ""),
    transactionId:
      payload.transId !== undefined && payload.transId !== null
        ? String(payload.transId)
        : null,
  };

  try {
    if (Number(payload.resultCode) === 0) {
      // Trừ tồn kho + cộng điểm + đặt paid (B1: không còn nhánh nạp ví).
      return await applyPaymentSuccess(payment, gatewayPatch);
    }
    // Thất bại → không cần restore vì chưa trừ tồn kho
    return await updatePayment(getDb(), payment.id, {
      status: "failed",
      failedAt: sql`now()`,
      gateway: gatewayPatch,
    });
  } catch (error) {
    // Nhả claim để MoMo gửi lại IPN có thể xử lý tiếp
    await releaseCallback(payment.id);
    throw error;
  }
});

// ==================== VNPAY ====================

export const createVnpayPaymentSession = guardDb(async (
  userId: string,
  payload: CreatePaymentInput,
  ipAddr: string,
) => {
  const orderId = createOrderId();
  const orderInfo =
    payload.orderInfo?.trim() || "Thanh toan don hang MiniSupermarket";
  const returnUrl =
    payload.redirectUrl?.trim() ||
    process.env.VNPAY_RETURN_URL ||
    "http://localhost:3100/payment/vnpay/return";

  const { amount, items } = await resolveItemsAndAmount(payload);

  // Tạo payment record pending, chưa trừ tồn kho — trừ khi VNPay xác nhận
  // VNPay's IPN URL is configured in the merchant portal, not per request.
  // Mongo: PaymentModel.create({...})
  const payment = await insertPayment(getDb(), {
    userId,
    provider: "vnpay",
    orderId,
    amount,
    orderInfo,
    status: "pending",
    fulfillmentStatus: "to_confirm",
    shippingAddress: payload.shippingAddress || null,
    shippingMethod: payload.shippingMethod || null,
    items,
    gateway: {
      returnUrl,
      meta: payload.extraData ? { extraData: payload.extraData } : null,
    },
  });

  try {
    const { params, payUrl } = createVnpayPaymentUrl({
      orderId,
      amount,
      orderInfo,
      returnUrl,
      ipAddr,
      locale: payload.lang,
    });

    // Mongo: payment.save()
    const saved = await updatePayment(getDb(), payment.id, {
      gateway: { createRequest: params, payUrl },
    });
    return normalizePaymentResponse(saved);
  } catch (error) {
    await updatePayment(getDb(), payment.id, {
      status: "failed",
      failedAt: sql`now()`,
      gateway: {
        message: error instanceof Error ? error.message : "Failed to create VNPay payment",
      },
    });
    throw error;
  }
});

// RspCode theo đặc tả IPN của VNPay.
type VnpayCallbackResult = {
  RspCode: "00" | "01" | "02" | "04" | "97" | "99";
  Message: string;
  payment?: ReturnType<typeof normalizePaymentResponse>;
};

// Handles both the IPN (server-to-server) and the return URL (browser) — both
// carry the same VNPay-signed query, so either may confirm the order. The
// atomic claim on gw_callback_payload ensures only the first one deducts stock.
export const processVnpayCallback = guardDb(async (
  query: Record<string, string>,
): Promise<VnpayCallbackResult> => {
  if (!verifyVnpaySignature(query)) {
    return { RspCode: "97", Message: "Invalid signature" };
  }
  if (carriesNul(query)) {
    return { RspCode: "99", Message: "Invalid callback" };
  }

  const orderId = query.vnp_TxnRef;
  // Mongo: PaymentModel.findOne({ orderId, provider: "vnpay" })
  const existing =
    typeof orderId === "string" ? await findPayment({ orderId, provider: "vnpay" }) : null;
  if (!existing) {
    return { RspCode: "01", Message: "Order not found" };
  }

  if (Number(query.vnp_Amount) !== Math.round(existing.amount * 100)) {
    return { RspCode: "04", Message: "Invalid amount" };
  }

  const payment = await claimCallback(existing.id, query);
  if (!payment) {
    // Another callback is still working on it: "99" makes VNPay retry,
    // "02" would tell it the order is settled.
    if (await isStillAwaitingCallback(existing.id)) {
      return { RspCode: "99", Message: "Order is being processed" };
    }
    return {
      RspCode: "02",
      Message: "Order already confirmed",
      payment: normalizePaymentResponse((await findPayment({ id: existing.id })) ?? existing),
    };
  }

  const gatewayPatch: Partial<PaymentGateway> = {
    resultCode: query.vnp_ResponseCode ?? null,
    message: `VNPay response ${query.vnp_ResponseCode}`, // i18n-ignore stored gateway data, not a response message
    transactionId: query.vnp_TransactionNo || null,
  };

  let saved: PaymentDoc;
  try {
    if (
      query.vnp_ResponseCode === "00" &&
      query.vnp_TransactionStatus === "00"
    ) {
      saved = await applyPaymentSuccess(payment, gatewayPatch);
    } else {
      // Thất bại → không cần restore vì chưa trừ tồn kho
      saved = await updatePayment(getDb(), payment.id, {
        status: "failed",
        failedAt: sql`now()`,
        gateway: gatewayPatch,
      });
    }
  } catch (error) {
    // Nhả claim để VNPay gửi lại IPN có thể xử lý tiếp
    console.log("[processVnpayCallback] error", error);
    await releaseCallback(payment.id);
    return { RspCode: "99", Message: "Unknown error" };
  }

  return {
    RspCode: "00",
    Message: "Confirm Success",
    payment: normalizePaymentResponse(saved),
  };
});

// ==================== WALLET CHECKOUT ====================

// Spec §5: inventory is another database, so only the steps inside payment
// (debit + order + points) share a transaction; the HTTP stock deduction is
// compensated with a restore when that transaction fails.
export const checkoutWithWallet = guardDb(async (
  userId: string,
  payload: CreatePaymentInput,
) => {
  console.log("[checkoutWithWallet] start", { userId, payload });

  const orderId = createOrderId();
  const orderInfo =
    payload.orderInfo?.trim() || "Thanh toan don hang MiniSupermarket";

  const { amount, items } = await resolveItemsAndAmount(payload);
  console.log("[checkoutWithWallet] resolvedItems", { amount, items });

  // Kiểm nhanh số dư — không đủ thì dừng ngay, chưa chạm kho, không tạo ví.
  const wallet = await findWallet(userId);
  if (!wallet || wallet.balance < amount) {
    throw new Error("Insufficient balance");
  }

  // Trừ tồn kho — chỉ khi có items cụ thể. Thanh toán theo `amount` (giỏ hàng
  // chưa gắn inventoryId thật) thì bỏ qua, giống nhánh IPN của MoMo.
  const stock = items.map((item) => ({
    inventoryId: item.productId,
    quantity: item.quantity,
  }));
  if (stock.length > 0) {
    console.log("[checkoutWithWallet] buying inventory...");
    await buyInventoryByList(stock);
    console.log("[checkoutWithWallet] inventory bought");
  } else {
    console.log("[checkoutWithWallet] amount-only checkout, skipping inventory");
  }

  // A wallet checkout is always a real purchase (never a top-up), so award
  // points on the order amount.
  const earned = pointsForAmount(amount);

  let payment: PaymentDoc;
  try {
    payment = await getDb().transaction(async (tx) => {
      // Mongo: debitWallet → PaymentModel.create → earnPoints → save, separately.
      await debitWallet(userId, amount, tx);
      const created = await insertPayment(tx, {
        userId,
        provider: "wallet",
        orderId,
        amount,
        orderInfo,
        status: "paid",
        fulfillmentStatus: "to_confirm",
        shippingAddress: payload.shippingAddress || null,
        shippingMethod: payload.shippingMethod || null,
        items,
        // Ví nội bộ không đi qua cổng nào — chỉ ghi kết quả.
        gateway: { resultCode: "0", message: "Thanh toán bằng ví thành công" }, // i18n-ignore stored in gateway.message, not a response message
        paidAt: sql`now()`,
        pointsAwarded: earned > 0 ? earned : 0,
      });
      if (earned > 0) {
        await earnPoints(userId, earned, orderId, tx);
      }
      await notifyOrderPlaced(tx, created);
      return created;
    });
  } catch (error) {
    // Ví/đơn không ghi được (vd. đơn khác vừa tiêu hết tiền) → trả lại kho.
    if (stock.length > 0) {
      console.log("[checkoutWithWallet] order failed, restoring inventory...");
      try {
        await restoreInventoryByList(stock);
      } catch (restoreError) {
        console.error("[checkoutWithWallet] stock restore failed", restoreError);
      }
    }
    throw error;
  }

  console.log("[checkoutWithWallet] payment record created", {
    paymentId: payment.id,
  });

  if (stock.length > 0) {
    await recordBuyActivities(userId, items);
  }

  return normalizePaymentResponse(payment);
});

// ==================== COMMON ====================

// Mongo: PaymentModel.findOne({ orderId, userId })
export const getPaymentForUser = guardDb(async (orderId: string, userId: string) => {
  const payment = await findPayment({ orderId, userId });

  if (!payment) {
    throw new Error("Payment not found");
  }

  return normalizePaymentResponse(payment);
});

// ==================== ORDERS (buyer + seller) ====================

type ListOrdersOptions = {
  status?: string;
  limit?: number;
};

const FULFILLMENT_FLOW: Record<string, string> = {
  confirm: "processing",
  ship: "shipped",
  deliver: "delivered",
};

const REQUIRED_PRIOR_STATUS: Record<string, string> = {
  confirm: "to_confirm",
  ship: "processing",
  deliver: "shipped",
};

// Mongo: PaymentModel.find({ userId, fulfillmentStatus? }).sort({ createdAt: -1 }).limit(n)
export const listOrdersForBuyer = guardDb(async (
  userId: string,
  options: ListOrdersOptions = {},
) => {
  const { status, limit = 20 } = options;
  if (hasNul(userId) || hasNul(status)) return [];
  const where = and(
    eq(payments.userId, userId),
    status ? eq(payments.fulfillmentStatus, status as FulfillmentStatus) : undefined,
  );

  const docs = await listPayments(where, clampLimit(limit));

  return docs.map(normalizePaymentResponse);
});

// Mongo: PaymentModel.find({ "items.sellerId": sellerId, status: "paid", fulfillmentStatus? })
export const listOrdersForSeller = guardDb(async (
  sellerId: string,
  options: ListOrdersOptions = {},
) => {
  const { status } = options;
  if (hasNul(sellerId) || hasNul(status)) return [];
  const where = and(
    eq(payments.status, "paid"),
    sql`exists (select 1 from ${paymentItems} where ${paymentItems.paymentId} = ${payments.id} and ${paymentItems.sellerId} = ${sellerId})`,
    status ? eq(payments.fulfillmentStatus, status as FulfillmentStatus) : undefined,
  );

  const docs = await listPayments(where);

  return docs.map((p) => normalizeSellerOrder(p, sellerId));
});

// Mongo: PaymentModel.findOne({ orderId })
export const getSellerOrderById = guardDb(async (
  orderId: string,
  sellerId: string,
) => {
  const payment = await findPayment({ orderId });
  if (!payment) {
    throw new Error("Payment not found");
  }

  const ownsItem = (payment.items || []).some(
    (i: { sellerId?: string | null }) => String(i.sellerId) === String(sellerId),
  );
  if (!ownsItem) {
    throw new Error("Payment not found");
  }

  return normalizeSellerOrder(payment, sellerId);
});

// lock_timeout (55P03): another request holds the order's row lock (e.g. a
// cancel waiting on inventory) — answer a stable message, not the PG text.
const lockedOrRethrow = (error: unknown): never => {
  if (isLockTimeout(error)) throw new Error("Order is busy, retry");
  return rethrowDb(error);
};

export type OrderProcessing = {
  eventId: string;
  type: "order.processing";
  orderId: string;
  buyerId: string;
  sellerIds: string[];
  shipping: { fullName: string; phone: string; line1: string; city: string; lat: number | null; lng: number | null };
  occurredAt: string;
};

export type TrackingEventMessage = {
  eventId: string;
  type: "tracking.event";
  orderId: string;
  buyerId: string;
  sellerIds: string[];
  scan: "picked_up" | "arrived_hub" | "departed_hub" | "out_for_delivery" | "delivered" | "failed_attempt";
  hubName: string | null;
  shipmentStatus: string;
  eta: string | null;
  occurredAt: string;
};

const sellerIdsOf = (payment: PaymentDoc): string[] => [
  ...new Set(
    (payment.items || [])
      .map((i: { sellerId?: string | null }) => i.sellerId)
      .filter((id): id is string => !!id)
      .map(String),
  ),
];

export type OrderPlaced = {
  eventId: string;
  type: "order.placed";
  orderId: string;
  buyerId: string;
  sellerIds: string[];
  amount: number;
  occurredAt: string;
};

// Called inside the transaction that makes the order paid, so sellers hear
// about the order iff it exists (realtime pushes it to their open pages).
async function notifyOrderPlaced(tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0], payment: PaymentDoc) {
  const sellerIds = sellerIdsOf(payment);
  if (sellerIds.length === 0) return;
  const payload: OrderPlaced = {
    eventId: crypto.randomUUID(),
    type: "order.placed",
    orderId: payment.orderId,
    buyerId: payment.userId,
    sellerIds,
    amount: Number(payment.amount),
    occurredAt: new Date().toISOString(),
  };
  await tx.insert(outbox).values({ topic: "order-events", key: payment.orderId, payload });
}

const buildOrderProcessing = (payment: PaymentDoc): OrderProcessing => {
  const a = payment.shippingAddress;
  const sellerIds = sellerIdsOf(payment);
  return {
    eventId: crypto.randomUUID(),
    type: "order.processing",
    orderId: payment.orderId,
    buyerId: payment.userId,
    sellerIds,
    shipping: {
      fullName: a?.fullName ?? "",
      phone: a?.phone ?? "",
      line1: a?.line1 ?? "",
      city: a?.city ?? "",
      lat: a?.lat ?? null,
      lng: a?.lng ?? null,
    },
    occurredAt: new Date().toISOString(),
  };
};

/**
 * Follows tracking: picked_up moves processing → shipped, delivered moves shipped →
 * delivered. The WHERE on the current status makes replays and out-of-order events no-ops
 * (and leaves cancelled orders alone). A DB failure propagates so the consumer redelivers.
 */
export const applyTrackingEvent = async (msg: TrackingEventMessage): Promise<void> => {
  if (msg.type !== "tracking.event") return;
  const move =
    msg.scan === "picked_up"
      ? { from: "processing", to: "shipped" }
      : msg.scan === "delivered"
        ? { from: "shipped", to: "delivered" }
        : null;
  if (!move) return;
  await getDb()
    .update(payments)
    .set({ fulfillmentStatus: move.to as FulfillmentStatus })
    .where(and(eq(payments.orderId, msg.orderId), eq(payments.fulfillmentStatus, move.from as FulfillmentStatus)));
};

export const advanceFulfillment = async (
  orderId: string,
  sellerId: string,
  action: "confirm" | "ship" | "deliver",
  trackingNo?: string,
) => {
  const nextStatus = FULFILLMENT_FLOW[action];
  if (!nextStatus) {
    throw new Error("Invalid fulfillment action");
  }

  try {
    return await getDb().transaction(async (tx) => {
      // Mongo: PaymentModel.findOne({ orderId }) — now row-locked until commit.
      const payment = await findPayment({ orderId }, { db: tx, forUpdate: true });
      if (!payment) {
        throw new Error("Payment not found");
      }

      const ownsItem = (payment.items || []).some(
        (i: { sellerId?: string | null }) => String(i.sellerId) === String(sellerId),
      );
      if (!ownsItem) {
        throw new Error("Payment not found");
      }

      if (payment.status !== "paid") {
        throw new Error("Order is not paid");
      }

      if (payment.fulfillmentStatus === "cancelled") {
        throw new Error("Order is cancelled");
      }

      if (payment.fulfillmentStatus !== REQUIRED_PRIOR_STATUS[action]) {
        throw new Error(
          `Cannot ${action} an order in status "${payment.fulfillmentStatus}"`,
        );
      }

      // Mongo: payment.save()
      const updated = await updatePayment(tx, payment.id, {
        fulfillmentStatus: nextStatus as FulfillmentStatus,
        ...(action === "ship" && trackingNo ? { trackingNo } : {}),
      });
      // Same transaction as the status change: the event exists iff the order is processing.
      if (action === "confirm") {
        await tx.insert(outbox).values({
          topic: "order-events",
          key: payment.orderId,
          payload: buildOrderProcessing(payment),
        });
      }
      return normalizeSellerOrder(updated, sellerId);
    });
  } catch (error) {
    return lockedOrRethrow(error);
  }
};

export const CARRIER_TOO_LATE = "Đơn đã được giao cho đơn vị vận chuyển, không thể huỷ";

export const cancelOrder = async (orderId: string, actorId: string) => {
  try {
    return await getDb().transaction(async (tx) => {
      // Row lock: a concurrent cancel waits here, then sees "cancelled" and
      // returns without refunding twice (Mongo could refund twice).
      const payment = await findPayment({ orderId }, { db: tx, forUpdate: true });
      if (!payment) {
        throw new Error("Payment not found");
      }

      const isBuyer = String(payment.userId) === String(actorId);
      const isSeller = (payment.items || []).some(
        (i: { sellerId?: string | null }) => String(i.sellerId) === String(actorId),
      );
      if (!isBuyer && !isSeller) {
        throw new Error("Payment not found");
      }

      // Idempotent — a second cancel is a no-op.
      if (payment.fulfillmentStatus === "cancelled") {
        return normalizePaymentResponse(payment);
      }

      if (!["to_confirm", "processing"].includes(payment.fulfillmentStatus)) {
        throw new Error(
          `Cannot cancel an order that is already "${payment.fulfillmentStatus}"`,
        );
      }

      // A processing order may already be with the carrier: tracking decides, after the
      // row lock (so a concurrent cancel serialises) and before any money moves.
      if (payment.fulfillmentStatus === "processing") {
        let outcome: Awaited<ReturnType<typeof cancelShipment>>;
        try {
          outcome = await cancelShipment(orderId);
        } catch {
          throw new Error(TRACKING_UNAVAILABLE);
        }
        if (outcome === "too_late") throw new Error(CARRIER_TOO_LATE);
        if (outcome !== "cancelled") throw new Error(TRACKING_UNAVAILABLE);
      }

      // Refund + restore only for a paid wallet order. MoMo refunds are out of scope.
      const refund = payment.status === "paid" && payment.provider === "wallet";
      let refundedAt: SQL | null = null;
      if (refund) {
        await creditWallet(payment.userId, payment.amount, tx);
        refundedAt = sql`now()`;
      }
      // TODO MoMo refund — out of scope for v1 (only wallet refunds are automated).

      // Mongo: payment.save()
      const updated = await updatePayment(tx, payment.id, {
        fulfillmentStatus: "cancelled",
        cancelledAt: sql`now()`,
        ...(refundedAt ? { refundedAt } : {}),
      });

      // Stock goes back last, after every DB write of this cancel succeeded:
      // a failed write then never leaves restored stock behind an active order
      // (which the next cancel would restore again). An HTTP failure here
      // still rolls everything back. Only a failed COMMIT is left (spec §5).
      // Y7 (accepted, spec §5): restore succeeded but COMMIT then fails → the
      // order stays active and a later cancel restores the stock again.
      if (refund && payment.items.length > 0) {
        await restoreInventoryByList(stockLines(payment));
      }
      return normalizePaymentResponse(updated);
    });
  } catch (error) {
    return lockedOrRethrow(error);
  }
};
