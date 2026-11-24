// Postgres access for activity history. DB only: no Redis/Kafka imports, so
// tests can load it without those services running.
import { desc, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { userActivities } from "../db/schema";
import type { UserActivity } from "./redis.service";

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
export const saveEvents = async (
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
};

/** Newest first; rows of one flush share created_at, so uuidv7 id breaks the tie. */
export const getActivityHistory = async (
  userId: string,
  limit: number = 20,
): Promise<HistoryView[]> => {
  const rows = await getDb()
    .select()
    .from(userActivities)
    .where(eq(userActivities.userId, userId))
    .orderBy(desc(userActivities.createdAt), desc(userActivities.id))
    .limit(clampLimit(limit, 20, 1000));
  return rows.map(toHistoryView);
};
