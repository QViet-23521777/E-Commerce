// Postgres storage for orders. Rows are rebuilt into the old Mongo document
// shape (`gateway{}`, `shippingAddress`, `items[]`) so the response
// normalizers in payment.service keep their bodies.
import { and, asc, desc, eq, inArray, SQL, sql } from "drizzle-orm";
import { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { Conn, getDb } from "../db/client";
import { hasNul } from "../db/pgErrors";
import {
  FulfillmentStatus,
  IPaymentItem,
  IShippingAddress,
  PaymentProvider,
  PaymentStatus,
  paymentItems,
  payments,
} from "../db/schema";

type PaymentRow = typeof payments.$inferSelect;
type ItemRow = typeof paymentItems.$inferSelect;
// A timestamp we write: a value, null, or sql`now()` (DB clock).
type TimeValue = Date | null | SQL;
type Json = Record<string, unknown> | null;

export type PaymentGateway = {
  payUrl: string | null;
  deeplink: string | null;
  qrCodeUrl: string | null;
  returnUrl: string | null;
  transactionId: string | null;
  resultCode: string | null;
  message: string | null;
  createRequest: Json;
  createResponse: Json;
  callbackPayload: Json;
  callbackAt: Date | null;
  meta: Json;
};

export type PaymentDoc = {
  id: string;
  userId: string;
  provider: PaymentProvider;
  orderId: string;
  amount: number;
  currency: string;
  orderInfo: string;
  status: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  shippingAddress: (Required<Omit<IShippingAddress, "lat" | "lng">> & { lat: number | null; lng: number | null }) | null;
  shippingMethod: string | null;
  trackingNo: string | null;
  cancelledAt: Date | null;
  refundedAt: Date | null;
  items: IPaymentItem[];
  gateway: PaymentGateway;
  paidAt: Date | null;
  failedAt: Date | null;
  pointsAwarded: number;
  createdAt: Date;
  updatedAt: Date;
};

type GatewayPatch = Partial<Omit<PaymentGateway, "callbackAt">> & { callbackAt?: TimeValue };

export type NewPayment = {
  userId: string;
  provider: PaymentProvider;
  orderId: string;
  amount: number;
  currency?: string;
  orderInfo: string;
  status?: PaymentStatus;
  fulfillmentStatus?: FulfillmentStatus;
  shippingAddress?: IShippingAddress | null;
  shippingMethod?: string | null;
  items?: IPaymentItem[];
  gateway?: GatewayPatch;
  paidAt?: TimeValue;
  pointsAwarded?: number;
};

export type PaymentPatch = {
  status: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  trackingNo: string | null;
  cancelledAt: TimeValue;
  refundedAt: TimeValue;
  paidAt: TimeValue;
  failedAt: TimeValue;
  pointsAwarded: number;
  gateway: GatewayPatch;
};

const GATEWAY_COLUMNS = {
  payUrl: "gwPayUrl",
  deeplink: "gwDeeplink",
  qrCodeUrl: "gwQrCodeUrl",
  returnUrl: "gwReturnUrl",
  transactionId: "gwTransactionId",
  resultCode: "gwResultCode",
  message: "gwMessage", // i18n-ignore database column name
  createRequest: "gwCreateRequest",
  createResponse: "gwCreateResponse",
  callbackPayload: "gwCallbackPayload",
  callbackAt: "gwCallbackAt",
  meta: "gwMeta",
} as const;

// gateway.* → gw_* columns; keys left undefined are not touched.
const flattenGateway = (g: GatewayPatch = {}) => {
  const out: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(GATEWAY_COLUMNS)) {
    const v = (g as Record<string, unknown>)[key];
    if (v !== undefined) out[column] = v;
  }
  return out;
};

// Any object (even {}) stores all five columns; none stores five NULLs.
const flattenShipping = (s: IShippingAddress | null | undefined) =>
  s
    ? {
        shipFullName: s.fullName ?? "",
        shipPhone: s.phone ?? "",
        shipLine1: s.line1 ?? "",
        shipCity: s.city ?? "",
        shipZip: s.zip ?? "",
        shipLat: s.lat ?? null,
        shipLng: s.lng ?? null,
      }
    : {};

const toItem = (r: ItemRow): IPaymentItem => ({
  productId: r.productId,
  name: r.name,
  quantity: r.quantity,
  unitPrice: r.unitPrice,
  totalPrice: r.totalPrice,
  sellerId: r.sellerId,
  image: r.image,
  catalogProductId: r.catalogProductId,
});

const toShipping = (r: PaymentRow): PaymentDoc["shippingAddress"] =>
  r.shipFullName === null && r.shipPhone === null && r.shipLine1 === null && r.shipCity === null && r.shipZip === null
    ? null
    : {
        fullName: r.shipFullName ?? "",
        phone: r.shipPhone ?? "",
        line1: r.shipLine1 ?? "",
        city: r.shipCity ?? "",
        zip: r.shipZip ?? "",
        lat: r.shipLat,
        lng: r.shipLng,
      };

const toDoc = (r: PaymentRow, items: ItemRow[]): PaymentDoc => ({
  id: r.id,
  userId: r.userId,
  provider: r.provider,
  orderId: r.orderId,
  amount: r.amount,
  currency: r.currency,
  orderInfo: r.orderInfo,
  status: r.status,
  fulfillmentStatus: r.fulfillmentStatus,
  shippingAddress: toShipping(r),
  shippingMethod: r.shippingMethod,
  trackingNo: r.trackingNo,
  cancelledAt: r.cancelledAt,
  refundedAt: r.refundedAt,
  items: items.map(toItem),
  gateway: {
    payUrl: r.gwPayUrl,
    deeplink: r.gwDeeplink,
    qrCodeUrl: r.gwQrCodeUrl,
    returnUrl: r.gwReturnUrl,
    transactionId: r.gwTransactionId,
    resultCode: r.gwResultCode,
    message: r.gwMessage,
    createRequest: r.gwCreateRequest as Json,
    createResponse: r.gwCreateResponse as Json,
    callbackPayload: r.gwCallbackPayload as Json,
    callbackAt: r.gwCallbackAt,
    meta: r.gwMeta as Json,
  },
  paidAt: r.paidAt,
  failedAt: r.failedAt,
  pointsAwarded: r.pointsAwarded,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const loadItems = (db: Conn, paymentId: string) =>
  db.select().from(paymentItems).where(eq(paymentItems.paymentId, paymentId)).orderBy(asc(paymentItems.position));

/** Rebuild a document from a payments row already read or returned. */
export const loadDoc = async (db: Conn, row: PaymentRow): Promise<PaymentDoc> =>
  toDoc(row, await loadItems(db, row.id));

/** Insert an order and its items (in `position` order) atomically. */
export const insertPayment = (db: Conn, input: NewPayment): Promise<PaymentDoc> =>
  db.transaction(async (tx) => {
    const [row] = await tx
      .insert(payments)
      .values({
        userId: input.userId,
        provider: input.provider,
        orderId: input.orderId,
        amount: input.amount,
        currency: input.currency ?? "VND",
        orderInfo: input.orderInfo,
        status: input.status ?? "pending",
        fulfillmentStatus: input.fulfillmentStatus ?? "to_confirm",
        ...flattenShipping(input.shippingAddress),
        shippingMethod: input.shippingMethod ?? null,
        paidAt: input.paidAt ?? null,
        pointsAwarded: input.pointsAwarded ?? 0,
        ...flattenGateway(input.gateway),
      } as typeof payments.$inferInsert)
      .returning();
    const items = input.items ?? [];
    const itemRows = items.length
      ? await tx
          .insert(paymentItems)
          .values(
            items.map((it, position) => ({
              paymentId: row.id,
              position,
              productId: it.productId,
              catalogProductId: it.catalogProductId ?? null,
              sellerId: it.sellerId ?? null,
              name: it.name,
              image: it.image ?? null,
              quantity: it.quantity,
              unitPrice: it.unitPrice,
              totalPrice: it.totalPrice,
            })),
          )
          .returning()
      : [];
    return toDoc(row, itemRows.sort((a, b) => a.position - b.position));
  });

export type PaymentWhere = {
  orderId?: string;
  id?: string;
  userId?: string;
  provider?: PaymentProvider;
};

/** One order by any mix of keys; `forUpdate` row-locks it inside a transaction. */
export const findPayment = async (
  where: PaymentWhere,
  opts: { db?: Conn; forUpdate?: boolean } = {},
): Promise<PaymentDoc | null> => {
  // Postgres text rejects NUL; such a key can never match.
  if (Object.values(where).some(hasNul)) return null;
  const db = opts.db ?? getDb();
  const conds: SQL[] = [];
  if (where.orderId !== undefined) conds.push(eq(payments.orderId, where.orderId));
  if (where.id !== undefined) conds.push(eq(payments.id, where.id));
  if (where.userId !== undefined) conds.push(eq(payments.userId, where.userId));
  if (where.provider !== undefined) conds.push(eq(payments.provider, where.provider));
  const q = db.select().from(payments).where(and(...conds));
  const [row] = opts.forUpdate ? await q.for("update") : await q;
  return row ? loadDoc(db, row) : null;
};

/** Orders matching `where`, newest first; items loaded with one extra query. */
export const listPayments = async (where: SQL | undefined, limit?: number): Promise<PaymentDoc[]> => {
  const db = getDb();
  const base = db
    .select()
    .from(payments)
    .where(where)
    .orderBy(desc(payments.createdAt), desc(payments.id));
  const rows = limit === undefined ? await base : await base.limit(limit);
  if (rows.length === 0) return [];
  const items = await db
    .select()
    .from(paymentItems)
    .where(inArray(paymentItems.paymentId, rows.map((r) => r.id)))
    .orderBy(asc(paymentItems.position));
  const byPayment = new Map<string, ItemRow[]>();
  for (const it of items) {
    const list = byPayment.get(it.paymentId) ?? [];
    list.push(it);
    byPayment.set(it.paymentId, list);
  }
  return rows.map((r) => toDoc(r, byPayment.get(r.id) ?? []));
};

/** Patch an order (gateway.* flattened to gw_*) and return the new document. */
export const updatePayment = async (
  db: Conn,
  id: string,
  patch: Partial<PaymentPatch>,
): Promise<PaymentDoc> => {
  const { gateway, ...rest } = patch;
  const [row] = await db
    .update(payments)
    .set({ ...rest, ...flattenGateway(gateway), updatedAt: sql`now()` } as PgUpdateSetSource<typeof payments>)
    .where(eq(payments.id, id))
    .returning();
  if (!row) throw new Error("Payment not found");
  return loadDoc(db, row);
};
