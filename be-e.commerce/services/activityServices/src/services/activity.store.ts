// Postgres access for activity history. DB only: no Redis/Kafka imports, so
// tests can load it without those services running.
import { and, desc, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { userActivities } from "../db/schema";
import type { UserActivity } from "./redis.service";
import { isStorableText } from "../utils/text";
import { guardDb } from "../db/pgErrors";

type ActivityRow = typeof userActivities.$inferSelect;

export type HistoryView = {
  _id: string;
  userId: string;
  activity: ActivityRow["activity"];
  productId: string | null;
  keyword: string | null;
  categoryId: string | null;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Same keys and order as the Mongoose document (minus __v). An empty metadata
 * object is left out, as Mongoose `minimize` did.
 */
export const toHistoryView = (r: ActivityRow): HistoryView => ({
  _id: r.id,
  userId: r.userId,
  activity: r.activity,
  productId: r.productId,
  keyword: r.keyword,
  categoryId: r.categoryId,
  ...(Object.keys(r.metadata ?? {}).length > 0 ? { metadata: r.metadata } : {}),
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

/**
 * A positive whole number in [1, max]. Negative → its absolute value (Mongo
 * `.limit(-n)` did the same); 0 / not a number → fallback.
 */
export const clampLimit = (raw: unknown, fallback: number, max: number): number => {
  const n = Math.abs(Math.trunc(Number(raw)));
  if (!n) return fallback;
  return Math.min(max, Math.max(1, n));
};

/**
 * Write one flushed queue in a single INSERT (was insertMany). Queue-only
 * fields (timestamp, count) are not stored. Returns the number of rows.
 */
export const saveEvents = guardDb(async (
  userId: string,
  events: Pick<UserActivity, "activity" | "productId" | "keyword">[],
): Promise<number> => {
  if (events.length === 0) return 0;
  await getDb()
    .insert(userActivities)
    .values(
      events.map((e) => ({
        userId,
        activity: e.activity,
        productId: e.productId || null,
        keyword: e.keyword || null,
      })),
    );
  return events.length;
});

/** Every stored event of one user, for good. Returns the number of rows. */
export const deleteHistory = guardDb(async (userId: string): Promise<number> => {
  if (!isStorableText(userId)) return 0;
  const res = await getDb().delete(userActivities).where(eq(userActivities.userId, userId));
  return res.rowCount ?? 0;
});

/** Newest first; rows of one flush share created_at, so uuidv7 id breaks the tie. */
export const getActivityHistory = guardDb(async (
  userId: string,
  limit: number = 20,
): Promise<HistoryView[]> => {
  // Such an id can never have been stored; querying it would make Postgres throw.
  if (!isStorableText(userId)) return [];
  const rows = await getDb()
    .select()
    .from(userActivities)
    .where(eq(userActivities.userId, userId))
    .orderBy(desc(userActivities.createdAt), desc(userActivities.id))
    .limit(clampLimit(limit, 20, 1000));
  return rows.map(toHistoryView);
});

/**
 * "Customers who bought this also bought …" — a co-purchase recommendation.
 * Find everyone who bought `productId`, then rank the OTHER products those same
 * buyers purchased. Returns a list of catalog product ids (most co-purchased
 * first, each buyer counted once, ties by product id); the caller hydrates them against the product service.
 * Was distinct("userId") + aggregate($match/$group/$sort/$limit).
 */
export const getAlsoBought = guardDb(async (productId: string, limit: number = 8): Promise<string[]> => {
  if (!isStorableText(productId)) return [];
  const res = await getDb().execute(sql`
    with buyers as (
      select distinct user_id from user_activities
      where activity = 'buy' and product_id = ${productId}
    )
    select product_id, count(distinct user_id)::int as n
    from user_activities
    where activity = 'buy'
      and user_id in (select user_id from buyers)
      and product_id is not null and product_id <> '' and product_id <> ${productId}
    group by product_id
    order by n desc, product_id asc
    limit ${clampLimit(limit, 8, 20)}
  `);
  return res.rows.map((r) => (r as { product_id: string }).product_id);
});

export type Signals = {
  items: { activity: "view" | "click" | "buy"; productId: string; count: number; lastAt: string }[];
  searches: { keyword: string; count: number; lastAt: string }[];
  /** Every product ever bought, however long ago. */
  purchased: string[];
};

const SIGNAL_LIMIT = 200;

/** What the recommendations need to know about a user: the last 90 days, newest first. */
export const getSignals = guardDb(async (userId: string): Promise<Signals> => {
  if (!isStorableText(userId)) return { items: [], searches: [], purchased: [] };
  const t = userActivities;
  const mine = eq(t.userId, userId);
  const recent = gt(t.createdAt, sql`now() - interval '90 days'`);
  const count = sql<number>`count(*)::int`;
  const last = sql<Date>`max(${t.createdAt})`.mapWith(t.createdAt);
  const keyword = sql<string>`lower(trim(${t.keyword}))`;

  const [items, searches, bought] = await Promise.all([
    getDb()
      .select({ activity: t.activity, productId: t.productId, count, last })
      .from(t)
      .where(and(mine, recent, inArray(t.activity, ["view", "click", "buy"]), isNotNull(t.productId)))
      .groupBy(t.activity, t.productId)
      .orderBy(desc(last))
      .limit(SIGNAL_LIMIT),
    getDb()
      .select({ keyword, count, last })
      .from(t)
      .where(and(mine, recent, eq(t.activity, "search"), sql`${keyword} <> ''`))
      .groupBy(keyword)
      .orderBy(desc(last))
      .limit(SIGNAL_LIMIT),
    getDb()
      .selectDistinct({ productId: t.productId })
      .from(t)
      .where(and(mine, eq(t.activity, "buy"), isNotNull(t.productId))),
  ]);
  return {
    items: items.map((i) => ({
      activity: i.activity as "view" | "click" | "buy",
      productId: i.productId!,
      count: i.count,
      lastAt: i.last.toISOString(),
    })),
    searches: searches.map((s) => ({ keyword: s.keyword, count: s.count, lastAt: s.last.toISOString() })),
    purchased: bought.map((b) => b.productId!),
  };
});
