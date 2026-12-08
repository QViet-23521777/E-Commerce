import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const PAYMENT_PROVIDERS = ["momo", "vnpay", "wallet"] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];
export const PAYMENT_STATUSES = ["pending", "paid", "failed"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const FULFILLMENT_STATUSES = [
  "to_confirm",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
] as const;
export type FulfillmentStatus = (typeof FULFILLMENT_STATUSES)[number];
export const POINTS_TXN_TYPES = ["earn", "redeem"] as const;
export type PointsTransactionType = (typeof POINTS_TXN_TYPES)[number];

export interface IPaymentItem {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  sellerId?: string | null;
  image?: string | null;
  catalogProductId?: string | null;
}

export interface IShippingAddress {
  fullName?: string;
  phone?: string;
  line1?: string;
  city?: string;
  zip?: string;
  lat?: number;
  lng?: number;
}

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
const ts = (name: string) => timestamp(name, { withTimezone: true });
const timestamps = () => ({
  createdAt: ts("created_at").defaultNow().notNull(),
  updatedAt: ts("updated_at")
    .defaultNow()
    .notNull()
    // DB clock (same as defaultNow), not the app clock.
    .$onUpdate(() => sql`now()`),
});
// VND, whole number (B7).
const money = (name: string) => bigint(name, { mode: "number" });

// One row per order. The Mongo `gateway{}` and `shippingAddress{}` subdocuments
// are flattened into gw_* / ship_* columns; payment.store rebuilds them.
export const payments = pgTable(
  "payments",
  {
    id: id(),
    userId: text("user_id").notNull(),
    provider: text("provider", { enum: PAYMENT_PROVIDERS }).notNull(),
    orderId: text("order_id").notNull().unique(),
    amount: money("amount").notNull(),
    currency: text("currency").notNull().default("VND"),
    orderInfo: text("order_info").notNull(),
    status: text("status", { enum: PAYMENT_STATUSES }).notNull().default("pending"),
    fulfillmentStatus: text("fulfillment_status", { enum: FULFILLMENT_STATUSES })
      .notNull()
      .default("to_confirm"),
    // All five null = order created without an address.
    shipFullName: text("ship_full_name"),
    shipPhone: text("ship_phone"),
    shipLine1: text("ship_line1"),
    shipCity: text("ship_city"),
    shipZip: text("ship_zip"),
    // Buyer's map pin; both null when the buyer skipped it.
    shipLat: doublePrecision("ship_lat"),
    shipLng: doublePrecision("ship_lng"),
    shippingMethod: text("shipping_method"),
    trackingNo: text("tracking_no"),
    cancelledAt: ts("cancelled_at"),
    refundedAt: ts("refunded_at"),
    paidAt: ts("paid_at"),
    failedAt: ts("failed_at"),
    // Points already credited for this order (guards a re-fired callback).
    // bigint: a huge order or a long-time buyer could pass int4 (Y2).
    pointsAwarded: bigint("points_awarded", { mode: "number" }).notNull().default(0),
    gwPayUrl: text("gw_pay_url"),
    gwDeeplink: text("gw_deeplink"),
    gwQrCodeUrl: text("gw_qr_code_url"),
    gwReturnUrl: text("gw_return_url"),
    // Kept as strings: VNPay sends "00", MoMo sends numbers.
    gwTransactionId: text("gw_transaction_id"),
    gwResultCode: text("gw_result_code"),
    gwMessage: text("gw_message"),
    gwCreateRequest: jsonb("gw_create_request"),
    gwCreateResponse: jsonb("gw_create_response"),
    // SQL NULL until the first callback claims the order (claimCallback).
    gwCallbackPayload: jsonb("gw_callback_payload"),
    gwCallbackAt: ts("gw_callback_at"),
    gwMeta: jsonb("gw_meta"),
    ...timestamps(),
  },
  (t) => [
    index("payments_user_created_idx").on(t.userId, t.createdAt.desc()),
    index("payments_provider_idx").on(t.provider),
    index("payments_status_idx").on(t.status),
    index("payments_fulfillment_status_idx").on(t.fulfillmentStatus),
    check("payments_provider_valid", sql`${t.provider} in ('momo','vnpay','wallet')`),
    check("payments_status_valid", sql`${t.status} in ('pending','paid','failed')`),
    check(
      "payments_fulfillment_status_valid",
      sql`${t.fulfillmentStatus} in ('to_confirm','processing','shipped','delivered','cancelled')`,
    ),
    check("payments_amount_positive", sql`${t.amount} > 0`),
  ],
);

export const paymentItems = pgTable(
  "payment_items",
  {
    id: id(),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => payments.id, { onDelete: "cascade" }),
    // Order the items were sent in (not in the spec; keeps `items[]` stable).
    position: integer("position").notNull(),
    // = inventoryId
    productId: text("product_id").notNull(),
    catalogProductId: text("catalog_product_id"),
    sellerId: text("seller_id"),
    name: text("name").notNull(),
    image: text("image"),
    quantity: integer("quantity").notNull(),
    unitPrice: money("unit_price").notNull(),
    totalPrice: money("total_price").notNull(),
  },
  (t) => [
    index("payment_items_payment_idx").on(t.paymentId),
    index("payment_items_seller_idx").on(t.sellerId),
    check("payment_items_quantity_positive", sql`${t.quantity} > 0`),
  ],
);

export const wallets = pgTable(
  "wallets",
  {
    id: id(),
    userId: text("user_id").notNull().unique(),
    balance: money("balance").notNull().default(0),
    // Spendable points (decrease on redeem).
    points: bigint("points", { mode: "number" }).notNull().default(0),
    // Never decreases: drives the loyalty tier.
    lifetimePoints: bigint("lifetime_points", { mode: "number" }).notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    check("wallets_balance_nonneg", sql`${t.balance} >= 0`),
    // Read back as a JS number: past 2^53 it would silently lose precision (Y3).
    check("wallets_balance_max", sql`${t.balance} <= 9007199254740991`),
    check("wallets_points_nonneg", sql`${t.points} >= 0`),
    check("wallets_lifetime_points_nonneg", sql`${t.lifetimePoints} >= 0`),
  ],
);

export const pointsTransactions = pgTable(
  "points_transactions",
  {
    id: id(),
    userId: text("user_id").notNull(),
    type: text("type", { enum: POINTS_TXN_TYPES }).notNull(),
    // Always positive; `type` gives the direction.
    points: bigint("points", { mode: "number" }).notNull(),
    valueVnd: money("value_vnd"),
    orderId: text("order_id"),
    note: text("note").notNull().default(""),
    ...timestamps(),
  },
  (t) => [
    index("points_transactions_user_created_idx").on(t.userId, t.createdAt.desc()),
    check("points_transactions_type_valid", sql`${t.type} in ('earn','redeem')`),
  ],
);

// Transactional outbox: rows are written in the same transaction as the state
// change and published to Kafka by events/outbox.ts.
export const outbox = pgTable(
  "outbox",
  {
    id: id(),
    topic: text("topic").notNull(),
    key: text("key").notNull(),
    payload: jsonb("payload").notNull(),
    createdAt: ts("created_at").defaultNow().notNull(),
    publishedAt: ts("published_at"),
  },
  (t) => [index("outbox_unpublished_idx").on(t.createdAt).where(sql`published_at IS NULL`)],
);
