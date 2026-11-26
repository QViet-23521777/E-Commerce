import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const PRODUCT_STATUSES = ["pending", "approved", "rejected"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    // DB clock (same as defaultNow), not the app clock.
    .$onUpdate(() => sql`now()`),
});

// No `track` column: the ranking score is computed in SQL (TRACK_SQL) — Mongo
// only ever computed it in memory / in aggregates.
export const products = pgTable(
  "products",
  {
    id: id(),
    name: text("name").notNull(),
    // Lower-case, accent-stripped name used for search.
    normalize: text("normalize").notNull(),
    description: text("description").notNull(),
    // VND, whole number (B7).
    price: bigint("price", { mode: "number" }).notNull(),
    sale: doublePrecision("sale").notNull().default(0),
    imageUrl: text("image_url"),
    type: text("type"),
    point: integer("point").notNull().default(0),
    numPurchases: integer("num_purchases").notNull().default(0),
    status: text("status", { enum: PRODUCT_STATUSES }).notNull().default("pending"),
    rejectionReason: text("rejection_reason"),
    rating: doublePrecision("rating").notNull().default(0),
    numReviews: integer("num_reviews").notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    index("products_status_idx").on(t.status),
    index("products_normalize_trgm_idx").using("gin", sql`${t.normalize} gin_trgm_ops`),
    check("products_status_valid", sql`${t.status} in ('pending','approved','rejected')`),
    check("products_rating_range", sql`${t.rating} >= 0 and ${t.rating} <= 5`),
  ],
);

// Was the embedded `reviews` array; each review now has its own id (spec §6).
export const productReviews = pgTable(
  "product_reviews",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    author: text("author").notNull(),
    rating: integer("rating").notNull(),
    text: text("text").notNull().default(""),
    date: timestamp("date", { withTimezone: true }).defaultNow().notNull(),
    // Seller's public reply (all three null when there is none).
    replyBody: text("reply_body"),
    replyAuthor: text("reply_author"),
    replyAt: timestamp("reply_at", { withTimezone: true }),
    hidden: boolean("hidden").notNull().default(false),
    reportedCount: integer("reported_count").notNull().default(0),
  },
  (t) => [
    index("product_reviews_product_date_idx").on(t.productId, t.date),
    check("product_reviews_rating_range", sql`${t.rating} >= 0 and ${t.rating} <= 5`),
  ],
);

export const inventories = pgTable(
  "inventories",
  {
    id: id(),
    // A user-service id (uuid string) — cross-service, so text without FK.
    sellerId: text("seller_id").notNull(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    name: text("name").notNull(),
    quantity: integer("quantity").notNull(),
    ...timestamps(),
  },
  (t) => [
    // B8: one listing per seller and product.
    unique("inventories_seller_product_unique").on(t.sellerId, t.productId),
    index("inventories_seller_id_idx").on(t.sellerId),
    index("inventories_product_id_idx").on(t.productId),
    check("inventories_quantity_nonneg", sql`${t.quantity} >= 0`),
  ],
);
