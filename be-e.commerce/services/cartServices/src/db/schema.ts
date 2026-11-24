import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

// One cart item. The cart is stored as a whole blob — the frontend is the
// source of truth for structure and re-sends the full item list on every
// mutation (PUT), so the server stays a simple persistence layer. Item shape
// mirrors the frontend `CartItem` 1:1.
export type CartItem = {
  productId: string;
  name: string;
  image: string;
  price: number; // VND, integer
  qty: number;
  variant?: string;
  inventoryId?: string;
  sellerId?: string;
};

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    // DB clock (same as defaultNow), not the app clock.
    .$onUpdate(() => sql`now()`),
});

// One row per user. user_id is a cross-service id (user-service) — text, no FK.
export const carts = pgTable("carts", {
  id: id(),
  userId: text("user_id").notNull().unique(),
  items: jsonb("items").$type<CartItem[]>().notNull().default([]),
  couponCode: text("coupon_code"),
  ...timestamps(),
});

// A snapshot of a completed order's line items, so the confirmation /
// order-detail pages can render the basket (the payment record only stores
// an amount). One row per (user, order); order_id comes from payment-service.
export const orderSnapshots = pgTable(
  "order_snapshots",
  {
    id: id(),
    userId: text("user_id").notNull(),
    orderId: text("order_id").notNull(),
    items: jsonb("items").$type<CartItem[]>().notNull().default([]),
    subtotal: bigint("subtotal", { mode: "number" }).notNull().default(0),
    discount: bigint("discount", { mode: "number" }).notNull().default(0),
    total: bigint("total", { mode: "number" }).notNull().default(0),
    couponCode: text("coupon_code"),
    method: text("method", { enum: ["wallet", "momo"] }).notNull().default("wallet"),
    ...timestamps(),
  },
  (t) => [
    unique("order_snapshots_user_order").on(t.userId, t.orderId),
    index("order_snapshots_user_id_idx").on(t.userId),
    check("order_snapshots_method_valid", sql`${t.method} in ('wallet', 'momo')`),
    check(
      "order_snapshots_amounts_nonneg",
      sql`${t.subtotal} >= 0 and ${t.discount} >= 0 and ${t.total} >= 0`,
    ),
  ],
);
