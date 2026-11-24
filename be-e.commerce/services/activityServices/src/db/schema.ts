import { sql } from "drizzle-orm";
import { check, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const ACTIVITY_TYPES = ["view", "search", "click", "buy"] as const;

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    // DB clock (same as defaultNow), not the app clock.
    .$onUpdate(() => sql`now()`),
});

// product_id / keyword / category_id point at other services → text, no FK.
export const userActivities = pgTable(
  "user_activities",
  {
    id: id(),
    userId: text("user_id").notNull(),
    activity: text("activity", { enum: ACTIVITY_TYPES }).notNull(),
    productId: text("product_id"),
    keyword: text("keyword"),
    categoryId: text("category_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    ...timestamps(),
  },
  (t) => [
    index("user_activities_user_created_idx").on(t.userId, t.createdAt.desc()),
    index("user_activities_activity_created_idx").on(t.activity, t.createdAt.desc()),
    index("user_activities_product_activity_idx").on(t.productId, t.activity),
    check("user_activities_activity_valid", sql`${t.activity} in ('view','search','click','buy')`),
  ],
);
