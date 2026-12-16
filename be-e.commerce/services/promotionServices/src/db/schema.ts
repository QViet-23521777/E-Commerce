import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export type DiscountType = "percentage" | "fixed";
const DISCOUNT_TYPES = ["percentage", "fixed"] as const;

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    // DB clock (same as defaultNow), not the app clock.
    .$onUpdate(() => sql`now()`),
});

export const promotions = pgTable(
  "promotions",
  {
    id: id(),
    // Always stored trimmed + upper-case.
    code: text("code").notNull().unique(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    discountType: text("discount_type", { enum: DISCOUNT_TYPES }).notNull(),
    // Percent (may be fractional) or a fixed VND amount.
    discountValue: doublePrecision("discount_value").notNull(),
    minOrderAmount: bigint("min_order_amount", { mode: "number" }).notNull().default(0),
    maxDiscountAmount: bigint("max_discount_amount", { mode: "number" }),
    startDate: timestamp("start_date", { withTimezone: true }).notNull(),
    endDate: timestamp("end_date", { withTimezone: true }).notNull(),
    active: boolean("active").notNull().default(true),
    usageLimit: integer("usage_limit"),
    usedCount: integer("used_count").notNull().default(0),
    usageLimitPerUser: integer("usage_limit_per_user"),
    // null = admin/global promotion; otherwise the owning seller's user id.
    sellerId: text("seller_id"),
    // Set only for a live-session voucher (one per session); null for ordinary promotions.
    liveSessionId: text("live_session_id"),
    ...timestamps(),
  },
  (t) => [
    index("promotions_seller_id_idx").on(t.sellerId),
    index("promotions_live_session_id_idx").on(t.liveSessionId),
    index("promotions_active_window_idx").on(t.active, t.startDate, t.endDate),
    check("promotions_discount_type_valid", sql`${t.discountType} in ('percentage','fixed')`),
    check("promotions_discount_value_pos", sql`${t.discountValue} > 0`),
    check("promotions_min_order_nonneg", sql`${t.minOrderAmount} >= 0`),
    check("promotions_used_count_nonneg", sql`${t.usedCount} >= 0`),
    check("promotions_window_valid", sql`${t.endDate} > ${t.startDate}`),
    // P2: negative limits used to be storable.
    check("promotions_max_discount_nonneg", sql`${t.maxDiscountAmount} is null or ${t.maxDiscountAmount} >= 0`),
    check("promotions_usage_limit_nonneg", sql`${t.usageLimit} is null or ${t.usageLimit} >= 0`),
    check(
      "promotions_usage_limit_per_user_nonneg",
      sql`${t.usageLimitPerUser} is null or ${t.usageLimitPerUser} >= 0`,
    ),
  ],
);

// Replaces the productIds array; position keeps the order the client sent.
export const promotionProducts = pgTable(
  "promotion_products",
  {
    promotionId: uuid("promotion_id")
      .notNull()
      .references(() => promotions.id, { onDelete: "cascade" }),
    // Product lives in inventory-service → text, no FK.
    productId: text("product_id").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [primaryKey({ columns: [t.promotionId, t.productId] })],
);

// Replaces the redemptions array: one row per (promotion, user).
export const promotionRedemptions = pgTable(
  "promotion_redemptions",
  {
    promotionId: uuid("promotion_id")
      .notNull()
      .references(() => promotions.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    count: integer("count").notNull(),
    lastRedeemedAt: timestamp("last_redeemed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.promotionId, t.userId] }),
    check("promotion_redemptions_count_pos", sql`${t.count} > 0`),
  ],
);
