import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    // DB clock (same as defaultNow), not the app clock.
    .$onUpdate(() => sql`now()`),
});

// `order` is an SQL keyword — stored as sort_order, exposed as `order`.
export const categories = pgTable("categories", {
  id: id(),
  label: text("label").notNull(),
  slug: text("slug").notNull().unique(),
  iconName: text("icon_name").notNull().default("ShoppingBag"),
  productType: text("product_type").notNull().default(""),
  order: integer("sort_order").notNull().default(0),
  ...timestamps(),
});

export const feedback = pgTable(
  "feedback",
  {
    id: id(),
    // Cross-service id (user-service) — text, no FK.
    userId: text("user_id"),
    author: text("author").notNull().default("Anonymous"),
    email: text("email").notNull().default(""),
    subject: text("subject").notNull(),
    message: text("message").notNull(),
    rating: integer("rating").notNull().default(0),
    status: text("status", { enum: ["open", "resolved"] }).notNull().default("open"),
    urgent: boolean("urgent").notNull().default(false),
    reply: text("reply"),
    ...timestamps(),
  },
  (t) => [
    check("feedback_rating_range", sql`${t.rating} BETWEEN 0 AND 5`),
    check("feedback_status_valid", sql`${t.status} IN ('open', 'resolved')`),
    index("feedback_user_id_idx").on(t.userId),
    index("feedback_status_idx").on(t.status),
    index("feedback_created_at_idx").on(t.createdAt.desc()),
  ],
);

export const sellerBanks = pgTable("seller_banks", {
  id: id(),
  // Cross-service id (user-service) — text, no FK.
  sellerId: text("seller_id").notNull().unique(),
  bankName: text("bank_name").notNull().default(""),
  accountNo: text("account_no").notNull().default(""),
  ...timestamps(),
});
