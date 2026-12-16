import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { Conn, getDb } from "../db/client";
import { inventories, productReviews, products } from "../db/schema";

export type ProductRow = typeof products.$inferSelect;
export type ReviewRow = typeof productReviews.$inferSelect;

// Ranking score — same weights as the old in-memory `track` object
// (price 1, sale 0.8, numPurchases 1.5, point 10). float8 → a JS number.
export const TRACK_SQL = sql<number>`(${products.price} * 1 + ${products.sale} * 0.8 + ${products.numPurchases} * 1.5 + ${products.point} * 10)::float8`;

// "At least one shop carries it" — was Inventory.distinct("productId").
export const ownedFilter = sql`exists (select 1 from ${inventories} i where i.product_id = ${products.id})`;

export interface Reply {
  body: string;
  author: string;
  at: Date;
}

/** A review inside a product listing (all reviews, moderation fields included). */
export interface ReviewView {
  id: string;
  author: string;
  rating: number;
  text: string;
  date: Date;
  reply?: Reply;
  hidden: boolean;
  reportedCount: number;
}

/** A review on the public product page (hidden ones are filtered out). */
export interface PublicReview {
  id: string;
  author: string;
  rating: number;
  text: string;
  date: Date;
  reply: Reply | null;
}

export const toReply = (r: ReviewRow): Reply | null =>
  r.replyBody === null ? null : { body: r.replyBody, author: r.replyAuthor ?? "Shop", at: r.replyAt! };

export const toReviewView = (r: ReviewRow): ReviewView => {
  const reply = toReply(r);
  return {
    id: r.id,
    author: r.author,
    rating: r.rating,
    text: r.text,
    date: r.date,
    // Mongo stored no `reply` key until a seller replied.
    ...(reply ? { reply } : {}),
    hidden: r.hidden,
    reportedCount: r.reportedCount,
  };
};

export const toPublicReview = (r: ReviewRow): PublicReview => ({
  id: r.id,
  author: r.author,
  rating: r.rating,
  text: r.text,
  date: r.date,
  reply: toReply(r),
});

/** Reviews of many products in ONE query, oldest first, grouped by product id. */
export const loadReviews = async (
  productIds: string[],
  opts: { visibleOnly: boolean },
  db: Conn = getDb(),
): Promise<Map<string, ReviewRow[]>> => {
  const byProduct = new Map<string, ReviewRow[]>();
  if (productIds.length === 0) return byProduct;
  const where = opts.visibleOnly
    ? and(inArray(productReviews.productId, productIds), eq(productReviews.hidden, false))
    : inArray(productReviews.productId, productIds);
  const rows = await db
    .select()
    .from(productReviews)
    .where(where)
    .orderBy(asc(productReviews.date), asc(productReviews.id));
  for (const r of rows) {
    const list = byProduct.get(r.productId) ?? [];
    list.push(r);
    byProduct.set(r.productId, list);
  }
  return byProduct;
};

/** The product as the API returns it (Mongo document shape minus __v). */
export interface ProductView {
  _id: string;
  name: string;
  normalize: string;
  description: string;
  price: number;
  sale: number;
  imageUrl?: string;
  type?: string;
  point: number;
  numPurchases: number;
  status: ProductRow["status"];
  rejectionReason?: string;
  rating: number;
  numReviews: number;
  reviews: (ReviewView | PublicReview)[];
  createdAt: Date;
  updatedAt: Date;
  track?: number;
}

/**
 * The product as the Mongo document looked (minus __v): `_id`, key order of
 * the baseline, null optional columns left out, `track` only when computed.
 */
export const toProductView = (
  row: ProductRow & { track?: number | null },
  reviews: (ReviewView | PublicReview)[],
): ProductView => {
  const view: Record<string, unknown> = {};
  const fields: [string, unknown][] = [
    ["_id", row.id],
    ["name", row.name],
    ["normalize", row.normalize],
    ["description", row.description],
    ["price", row.price],
    ["sale", row.sale],
    ["imageUrl", row.imageUrl],
    ["type", row.type],
    ["point", row.point],
    ["numPurchases", row.numPurchases],
    ["status", row.status],
    ["rejectionReason", row.rejectionReason],
    ["rating", row.rating],
    ["numReviews", row.numReviews],
    ["reviews", reviews],
    ["createdAt", row.createdAt],
    ["updatedAt", row.updatedAt],
    ["track", row.track === undefined || row.track === null ? undefined : Number(row.track)],
  ];
  for (const [key, value] of fields) {
    if (value !== null && value !== undefined) view[key] = value;
  }
  return view as unknown as ProductView;
};

/** Product views with their full review lists, loading reviews once for the page. */
export const withReviews = async (
  rows: (ProductRow & { track?: number | null })[],
  db: Conn = getDb(),
): Promise<ProductView[]> => {
  const reviews = await loadReviews(rows.map((r) => r.id), { visibleOnly: false }, db);
  return rows.map((r) => toProductView(r, (reviews.get(r.id) ?? []).map(toReviewView)));
};
