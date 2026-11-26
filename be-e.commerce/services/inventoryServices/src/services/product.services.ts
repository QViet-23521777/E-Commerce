import cloudinary from "../config/cloudinary";
import { redisService } from "./redis.service";
import { and, asc, desc, eq, getTableColumns, gt, gte, ilike, inArray, lt, lte, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { Conn, getDb } from "../db/client";
import { escapeLike, guardDb, isUuid } from "../db/pgErrors";
import { PRODUCT_STATUSES, ProductStatus, inventories, productReviews, products } from "../db/schema";
import { ProductView, Reply, TRACK_SQL, loadReviews, ownedFilter, toProductView, toPublicReview, toReply, toReviewView, withReviews } from "./product.view";

/** Lower-case, accent-stripped text used for the `normalize` column and search. */
export const normalizeQuery = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

// ─── Input guards: keep client values inside what the columns can hold ───────
const INT4_MAX = 2147483647;
const INT4_MIN = -2147483648;
/** VND amount for a bigint column (B7): whole, 0 … MAX_SAFE_INTEGER. */
const money = (v: unknown) => Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.round(Number(v) || 0)));
/** A whole number that fits an integer column. */
const int4 = (v: unknown) => Math.min(INT4_MAX, Math.max(INT4_MIN, Math.trunc(Number(v) || 0)));
/** NUL bytes can't be stored in text: drop them from free text the user wrote. */
const stripNul = (v: unknown) => String(v ?? "").replace(/\u0000/g, "");
/** Equality on a text column; a NUL-containing value can't match any row. */
const textEq = (col: AnyPgColumn, v: unknown) => {
  const s = String(v ?? "");
  return s.includes("\u0000") ? sql`false` : eq(col, s);
};

const track: {
  price: number;
  sale: number;
  numPurchases: number;
  point: number;
} = {
  price: 1,
  sale: 0.8,
  numPurchases: 1.5,
  point: 10,
};

// Deterministic placeholder used when no usable image is supplied.
const placeholderImage = (name: string) =>
  `https://placehold.co/600x600/eeeeee/001a41?text=${encodeURIComponent(
    name.slice(0, 20),
  )}`;

const uploadToCloudinary = (fileBuffer: Buffer) =>
  new Promise<string>((resolve, reject) => {
    // Create an upload stream to Cloudinary; the callback fires on success/failure.
    const stream = cloudinary.uploader.upload_stream(
      { folder: "Product" }, // save to "Product" folder on Cloudinary
      (error, result) => {
        if (error) reject(error);
        else resolve(result!.secure_url);
      },
    );
    // Push the file Buffer (received from Multer) into the stream to start uploading
    stream.end(fileBuffer);
  });

export const createProduct = async (
  name: string,
  description: string,
  price: number,
  // Image is optional. Supply an uploaded file (→ Cloudinary) OR a direct image
  // URL (→ stored verbatim). When neither is usable, a placeholder is used.
  image: { fileBuffer?: Buffer; imageUrl?: string },
  type: string,
  point: number = 0,
  sale?: number,
  numPurchases?: number,
) => {
  let imageUrl: string;
  if (image.fileBuffer) {
    // Cloudinary is optional: if credentials are missing/invalid (e.g. local dev),
    // fall back to a deterministic placeholder so listing creation still succeeds.
    try {
      imageUrl = await uploadToCloudinary(image.fileBuffer);
    } catch (err) {
      console.warn(
        "[createProduct] Cloudinary upload failed, using placeholder image:",
        (err as { message?: string })?.message ?? err,
      );
      imageUrl = placeholderImage(name);
    }
  } else if (
    typeof image.imageUrl === "string" &&
    /^https?:\/\//i.test(image.imageUrl.trim())
  ) {
    imageUrl = image.imageUrl.trim();
  } else {
    imageUrl = placeholderImage(name);
  }

  // was Product.create({ ... })
  return guardDb(async () => {
    const [row] = await getDb()
      .insert(products)
      .values({
        name,
        normalize: normalizeQuery(name),
        description,
        // VND has no fractions (B7); integer columns get whole numbers in range.
        price: money(price),
        imageUrl,
        type,
        point: int4(point),
        ...(sale !== undefined && { sale: Number(sale) || 0 }),
        ...(numPurchases !== undefined && { numPurchases: int4(numPurchases) }),
      })
      .returning();
    return toProductView(row, []);
  })();
};

export const getProductById = guardDb(async (productId: string) => {
  // was Product.findOne({ _id, status: "approved" }); a non-uuid id cannot exist.
  if (!isUuid(productId)) throw new Error("Product does not exists");
  const [row] = await getDb()
    .select()
    .from(products)
    .where(and(eq(products.id, productId), eq(products.status, "approved")))
    .limit(1);
  if (!row) throw new Error("Product does not exists");
  // Moderated (hidden) reviews never reach the storefront; each keeps its id.
  const reviews = await loadReviews([row.id], { visibleOnly: true });
  return toProductView(row, (reviews.get(row.id) ?? []).map(toPublicReview));
});

// Page size from a query value: whole, positive (Mongo treated limit(-n) as n), capped.
const clampLimit = (n: unknown, fallback: number) =>
  Math.min(Math.max(Math.abs(Math.trunc(Number(n))) || fallback, 1), 100);

// A cursor value we can bind safely: a finite number (whole and in int4 range
// for integer columns) — anything else means "no cursor".
const cursorValue = (v: unknown, integer: boolean): number | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  if (integer && (!Number.isInteger(n) || n > INT4_MAX || n < INT4_MIN)) return undefined;
  return n;
};

// Keyset "after (lastValue, lastId)" for an `ORDER BY col DESC, id ASC` list —
// was { $or: [{ col: { $lt: v } }, { col: v, _id: { $gt: lastId } }] }.
const keyset = (col: AnyPgColumn, lastValue: number | undefined, lastId: unknown) =>
  lastValue !== undefined && isUuid(lastId)
    ? or(lt(col, lastValue), and(eq(col, lastValue), gt(products.id, lastId)))
    : undefined;

// Approved products at least one shop carries (was status + _id ∈ Inventory.distinct).
const approvedOwned = () => and(eq(products.status, "approved"), ownedFilter);

const topBy = async (col: AnyPgColumn, integer: boolean, limit: unknown, last: unknown, lastId: unknown) => {
  const rows = await getDb()
    .select()
    .from(products)
    .where(and(approvedOwned(), keyset(col, cursorValue(last, integer), lastId)))
    .orderBy(desc(col), asc(products.id))
    .limit(clampLimit(limit, 10));
  return withReviews(rows);
};

export const getTopProductPurchases = guardDb(
  async (limit: number = 10, lastnumPurchases?: number, lastId?: string) => {
    const items = await topBy(products.numPurchases, true, limit, lastnumPurchases, lastId);
    const lastItem = items[items.length - 1];
    return {
      items,
      nextCusor: lastItem ? { lastnumPurchases: lastItem.numPurchases, lastId: lastItem._id } : null,
    };
  },
);

export const getTopSale = guardDb(async (limit: number = 10, lastSale: number, lastId: string) => {
  const items = await topBy(products.sale, false, limit, lastSale, lastId);
  const lastItem = items[items.length - 1];
  return {
    items,
    nextCusor: lastItem ? { lastSale: lastItem.sale, lastId: lastItem._id } : null,
  };
});

export const getTopPoint = guardDb(async (limit: number = 10, lastPoint: number, lastId: string) => {
  const items = await topBy(products.point, true, limit, lastPoint, lastId);
  const lastItem = items[items.length - 1];
  return {
    items,
    nextCusor: lastItem ? { lastPoint: lastItem.point, lastId: lastItem._id } : null,
  };
});

export const getTopByType = guardDb(async (limit: number = 10, lastId: string, type: string) => {
  // was find({ type, status, _id: { $in: owned, $gt: lastId } }).sort({ _id: 1, … })
  const rows = await getDb()
    .select()
    .from(products)
    .where(
      and(
        approvedOwned(),
        textEq(products.type, type),
        isUuid(lastId) ? gt(products.id, lastId) : undefined,
      ),
    )
    .orderBy(asc(products.id))
    .limit(clampLimit(limit, 10));
  const items = await withReviews(rows);
  const lastItem = items[items.length - 1];
  return {
    items,
    nextCusor: lastItem ? { lastPoint: lastItem.point, lastId: lastItem._id } : null,
  };
});

// Columns the legacy loop could sort by when a "type" happened to be a field
// name; any other name sorted by nothing (Mongo) — i.e. by id here.
const SORTABLE: Record<string, AnyPgColumn> = {
  price: products.price,
  sale: products.sale,
  numPurchases: products.numPurchases,
  point: products.point,
  rating: products.rating,
  numReviews: products.numReviews,
  createdAt: products.createdAt,
};

const findApprovedOwned = async (element: string, ord: AnyPgColumn, ordAsc: boolean, limit: number) => {
  const byElement = SORTABLE[element];
  const rows = await getDb()
    .select()
    .from(products)
    .where(approvedOwned())
    // was .sort({ [element]: -1, _id: 1, [ord]: ±1 })
    .orderBy(...(byElement ? [desc(byElement)] : []), asc(products.id), ordAsc ? asc(ord) : desc(ord))
    .limit(limit);
  return withReviews(rows);
};

const trackOf = (p: ProductView) =>
  Number(p.price) * track.price +
  Number(p.sale ?? 0) * track.sale +
  Number(p.numPurchases ?? 0) * track.numPurchases +
  Number(p.point) * track.point;

// Ported loop as-is (known quirk kept: it can repeat one product up to `limit`).
export const getTopByListType = guardDb(async (limit: number = 2, type: string[]) => {
  const take = clampLimit(limit, 2);
  const listItems: ProductView[] = [];
  let lastPriceId: string = "";
  let lastSaleId: string = "";
  let lastnumPurchasesId: string = "";
  let lastPointId: string = "";

  let lastPrice: number = 0;
  let lastSale: number = 0;
  let lastnumPurchases: number = 0;
  let lastPoint: number = 0;

  const order: [string, AnyPgColumn, boolean][] = [
    ["price", products.price, true],
    ["sale", products.sale, false],
    ["numPurchases", products.numPurchases, false],
    ["point", products.point, false],
  ];
  let hasMore = true;

  while (listItems.length < take && hasMore) {
    let added = 0;

    for (const element of type) {
      for (const [ord, col, ordAsc] of order) {
        if (listItems.length >= take) break;

        const items = await findApprovedOwned(element, col, ordAsc, take);
        const lastItem = items[items.length - 1];
        if (lastItem) {
          if (ord === "price") {
            lastPriceId = lastItem._id;
            lastPrice = Number(lastItem.price);
          } else if (ord === "sale") {
            lastSaleId = lastItem._id;
            lastSale = Number(lastItem.sale ?? 0);
          } else if (ord === "numPurchases") {
            lastnumPurchasesId = lastItem._id;
            lastnumPurchases = Number(lastItem.numPurchases ?? 0);
          } else {
            lastPointId = lastItem._id;
            lastPoint = Number(lastItem.point);
          }
        }
        const firstItem = items[0];
        if (firstItem) {
          listItems.push({ ...firstItem, track: trackOf(firstItem) });
          added += 1;
        }
      }
    }

    if (added === 0) hasMore = false;
  }
  listItems.sort((a, b) => Number(b.track ?? 0) - Number(a.track ?? 0));
  return {
    listItems,
    nextCursor: {
      lastPriceId,
      lastSaleId,
      lastnumPurchasesId,
      lastPointId,
      lastPrice,
      lastSale,
      lastnumPurchases,
      lastPoint,
    },
  };
});

// Literal "contains" match on the normalized name (B6: was an unescaped $regex,
// so ".*" listed the whole catalogue and "(" threw). NUL can't be stored → no match.
const nameContains = (q: string) => {
  const needle = normalizeQuery(q);
  return needle.includes("\u0000") ? sql`false` : ilike(products.normalize, `%${escapeLike(needle)}%`);
};

export const findProduct = guardDb(
  async (find: string, limit: number = 10, lastTrack?: number, lastId?: string) => {
    const trackCursor = cursorValue(lastTrack, false);
    // was aggregate([$match regex, $addFields track, $sort {track:-1,_id:1}, $match keyset, $limit])
    const rows = await getDb()
      .select({ ...getTableColumns(products), track: TRACK_SQL })
      .from(products)
      .where(
        and(
          nameContains(String(find ?? "")),
          approvedOwned(),
          trackCursor !== undefined && isUuid(lastId)
            ? or(lt(TRACK_SQL, trackCursor), and(eq(TRACK_SQL, trackCursor), gt(products.id, lastId)))
            : undefined,
        ),
      )
      .orderBy(desc(TRACK_SQL), asc(products.id))
      .limit(clampLimit(limit, 10));
    const items = await withReviews(rows);
    const lastItem = items[items.length - 1];
    return {
      items,
      nextCursor: lastItem ? { lastTrack: lastItem.track, lastId: lastItem._id } : null,
    };
  },
);

// ─── STOREFRONT SEARCH (filters + sort + pagination) ────────────────────────
// A faceted search for the storefront /search page. Distinct from `findProduct`
// (which powers the recommendation engine and must keep its cursor signature):
// this one supports category/price/rating/in-stock filters, explicit sort
// orders, and page-based pagination with a total count.
export interface SearchOptions {
  q?: string;
  type?: string;
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  inStock?: boolean;
  onSale?: boolean;
  sort?: "relevance" | "price_asc" | "price_desc" | "newest" | "rating" | "popular";
  page?: number;
  limit?: number;
}

const finite = (v: unknown) => (v !== undefined && v !== null && Number.isFinite(Number(v)) ? Number(v) : undefined);
/** A price bound for the bigint column: min rounds up, max rounds down, both clamped. */
const priceBound = (v: unknown, side: "min" | "max") => {
  const n = finite(v);
  if (n === undefined) return undefined;
  const whole = side === "min" ? Math.ceil(n) : Math.floor(n);
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(-Number.MAX_SAFE_INTEGER, whole));
};

export const searchProductsAdvanced = guardDb(async (opts: SearchOptions) => {
  const page = Math.min(Math.max(1, Math.trunc(Number(opts.page)) || 1), 1_000_000);
  const limit = Math.min(Math.max(1, Math.trunc(Number(opts.limit)) || 12), 48);
  const skip = (page - 1) * limit;

  // price is bigint: 1.5 or 1e20 would be a 22P02/22003 error, so bound first.
  const minPrice = priceBound(opts.minPrice, "min");
  const maxPrice = priceBound(opts.maxPrice, "max");
  const minRating = finite(opts.minRating);
  const where = and(
    approvedOwned(),
    // was _id ∈ Inventory.aggregate($group sum(quantity) > 0)
    opts.inStock
      ? sql`(select coalesce(sum(i.quantity), 0) from ${inventories} i where i.product_id = ${products.id}) > 0`
      : undefined,
    typeof opts.q === "string" && opts.q.trim() ? nameContains(opts.q) : undefined,
    opts.type ? textEq(products.type, opts.type) : undefined,
    minPrice !== undefined ? gte(products.price, minPrice) : undefined,
    maxPrice !== undefined ? lte(products.price, maxPrice) : undefined,
    minRating !== undefined ? gte(products.rating, minRating) : undefined,
    opts.onSale ? gt(products.sale, 0) : undefined,
  );

  const sortBy =
    opts.sort === "price_asc"
      ? asc(products.price)
      : opts.sort === "price_desc"
        ? desc(products.price)
        : opts.sort === "newest"
          ? desc(products.createdAt)
          : opts.sort === "rating"
            ? desc(products.rating)
            : opts.sort === "popular"
              ? desc(products.numPurchases)
              : desc(TRACK_SQL); // relevance (default)

  // was one $facet { items, total } — now two queries in parallel.
  const [rows, [{ total }]] = await Promise.all([
    getDb()
      .select({ ...getTableColumns(products), track: TRACK_SQL })
      .from(products)
      .where(where)
      .orderBy(sortBy, asc(products.id))
      .offset(skip)
      .limit(limit),
    getDb().select({ total: sql<number>`count(*)::int` }).from(products).where(where),
  ]);
  const items = await withReviews(rows);

  return {
    items,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
});

const ACTIVITY = {
  view: 1500,
  search: 200,
  click: 300,
  buy: 500,
};

export const trackRecommendation = async (data: {
  userId: string;
  events: {
    activity: string;
    productId?: string;
    type?: string;
    keyword?: string;
  }[];
}) => {
  const { userId, events } = data;
  console.log(
    "Tracking inventory recommendation for user:",
    userId,
    "with events:",
    events,
  );

  const listItemsMap = new Map<string, ProductView>();

  const pushItems = (items: ProductView[]) => {
    for (const item of items) {
      const id = item._id.toString();
      if (!listItemsMap.has(id)) {
        listItemsMap.set(id, item);
      }
    }
  };

  // ─── CURSOR CHO findProduct ───
  let lastFindId: string = "";
  let lastFindTrack: number = 0;

  // ─── CURSOR CHO getTopByType ───
  let lastTopByTypeId: string = "";

  // ─── CURSOR CHO getTopProductPurchases ───
  let lastPurchasesId: string = "";
  let lastPurchasesNum: number = 0;

  // ─── CURSOR CHO getTopSale ───
  let lastSaleId: string = "";
  let lastSaleNum: number = 0;

  // ─── CURSOR CHO getTopPoint ───
  let lastPointId: string = "";
  let lastPointNum: number = 0;

  for (const event of events) {
    console.log("Processing event:", event);
    let { activity, productId, type, keyword } = event;

    // ─── SEARCH ───
    if (activity === "search" && keyword && keyword !== "") {
      const result = await findProduct(
        keyword.toString(),
        2,
        lastFindTrack,
        lastFindId,
      );
      console.log("Search result:", result);

      const lastItem = result.items[result.items.length - 1];
      if (lastItem) {
        lastFindId = lastItem._id.toString();
        lastFindTrack = Number(lastItem.track ?? 0);
        pushItems(result.items);
      }

      if (!type && result.items.length > 0) {
        type = result.items[0].type;
        console.log(`[SEARCH] Assigned type from search result:`, type);
      }
    }

    // ─── LẤY TYPE NẾU CHƯA CÓ ───
    if (!type && productId) {
      // was Product.findById(productId)
      if (isUuid(productId)) {
        const [row] = await getDb().select({ type: products.type }).from(products).where(eq(products.id, productId)).limit(1);
        if (row?.type) type = row.type;
      }
    }

    // ─── TOP BY TYPE (view / click / search) ───
    if (
      (activity === "view" || activity === "click" || activity === "search") &&
      type
    ) {
      const result = await getTopByType(2, lastTopByTypeId, type);
      console.log(`Top products for type "${type}":`, result);

      const lastItem = result.items[result.items.length - 1];
      if (lastItem) {
        lastTopByTypeId = lastItem._id.toString();
        pushItems(result.items);
      }
    }

    // ─── BUY → gọi cả 3 function ───
    if (activity === "buy") {
      const [resultPurchases, resultSale, resultPoint] = await Promise.all([
        getTopProductPurchases(6, lastPurchasesNum, lastPurchasesId),
        getTopSale(6, lastSaleNum, lastSaleId),
        getTopPoint(6, lastPointNum, lastPointId),
      ]);

      console.log(`Top purchases:`, resultPurchases);
      console.log(`Top sale:`, resultSale);
      console.log(`Top point:`, resultPoint);

      const lastPurchasesItem =
        resultPurchases.items[resultPurchases.items.length - 1];
      if (lastPurchasesItem) {
        lastPurchasesId = lastPurchasesItem._id.toString();
        lastPurchasesNum = lastPurchasesItem.numPurchases ?? 0;
        pushItems(resultPurchases.items);
      }

      const lastSaleItem = resultSale.items[resultSale.items.length - 1];
      if (lastSaleItem) {
        lastSaleId = lastSaleItem._id.toString();
        lastSaleNum = lastSaleItem.sale ?? 0;
        pushItems(resultSale.items);
      }

      const lastPointItem = resultPoint.items[resultPoint.items.length - 1];
      if (lastPointItem) {
        lastPointId = lastPointItem._id.toString();
        lastPointNum = lastPointItem.point ?? 0;
        pushItems(resultPoint.items);
      }
    }
  }

  // ─── TÍNH TRACK SCORE & SORT ───
  const listItems = Array.from(listItemsMap.values());
  console.log("Unique items before scoring:", listItems.length);

  for (const item of listItems) {
    item.track =
      item.price * track.price +
      (item.sale ?? 0) * track.sale +
      (item.numPurchases ?? 0) * track.numPurchases +
      item.point * track.point;
  }

  listItems.sort((a, b) => (b.track ?? 0) - (a.track ?? 0));

  // ─── LƯU REDIS ───
  await redisService.setRecommendationData(userId, {
    productId: listItems.map((item) => item._id.toString()),
    // A product without a type contributes nothing (was an `undefined` entry).
    types: [...new Set(listItems.map((item) => item.type).filter((t): t is string => Boolean(t)))],
    updatedAt: new Date(),
  });

  console.log("Updated recommendation data in Redis for user:", userId, {
    productId: listItems.map((item) => item._id.toString()),
    types: [...new Set(listItems.map((item) => item.type))],
  });

  return {
    userId,
    total: listItems.length,
    cursors: {
      lastFindId,
      lastFindTrack,
      lastTopByTypeId,
      lastPurchasesId,
      lastPurchasesNum,
      lastSaleId,
      lastSaleNum,
      lastPointId,
      lastPointNum,
    },
    items: listItems,
  };
};

export const trackingWithoutData = async (
  lastPurchasesId = "",
  lastPurchasesNum = 0,
  lastSaleId = "",
  lastSaleNum = 0,
  lastPointId = "",
  lastPointNum = 0,
) => {
  const listItems: ProductView[] = [];

  const resultPurchases = await getTopProductPurchases(
    2,
    lastPurchasesNum,
    lastPurchasesId,
  );
  const lastPurchasesItem =
    resultPurchases.items[resultPurchases.items.length - 1];
  if (lastPurchasesItem) {
    lastPurchasesId = lastPurchasesItem._id.toString();
    lastPurchasesNum = lastPurchasesItem.numPurchases ?? 0;
    listItems.push(...resultPurchases.items);
  }

  const resultPoint = await getTopPoint(2, lastPointNum, lastPointId);
  const lastPointItem = resultPoint.items[resultPoint.items.length - 1];
  if (lastPointItem) {
    lastPointId = lastPointItem._id.toString();
    lastPointNum = lastPointItem.point ?? 0;
    listItems.push(...resultPoint.items);
  }

  const resultSale = await getTopSale(2, lastSaleNum, lastSaleId);
  const lastSaleItem = resultSale.items[resultSale.items.length - 1];
  if (lastSaleItem) {
    lastSaleId = lastSaleItem._id.toString();
    lastSaleNum = lastSaleItem.sale ?? 0;
    listItems.push(...resultSale.items);
  }

  const seen = new Set<string>();
  const uniqueItems = listItems.filter((item) => {
    const id = item._id.toString();
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });

  for (const item of uniqueItems) {
    item.track =
      item.price * track.price +
      (item.sale ?? 0) * track.sale +
      (item.numPurchases ?? 0) * track.numPurchases +
      item.point * track.point;
  }

  uniqueItems.sort((a, b) => (b.track ?? 0) - (a.track ?? 0));

  return {
    total: uniqueItems.length,
    cursors: {
      lastPurchasesId,
      lastPurchasesNum,
      lastSaleId,
      lastSaleNum,
      lastPointId,
      lastPointNum,
    },
    items: uniqueItems,
  };
};

export const listProductsByStatus = guardDb(async (status: string = "pending", limit: number = 50) => {
  const take = Math.min(Math.max(Math.trunc(Number(limit)) || 50, 1), 200);
  if (!(PRODUCT_STATUSES as readonly string[]).includes(status)) return [];
  // was find({ status }).sort({ createdAt: -1 }).limit(limit)
  const rows = await getDb()
    .select()
    .from(products)
    .where(eq(products.status, status as ProductStatus))
    .orderBy(desc(products.createdAt), desc(products.id))
    .limit(take);
  if (rows.length === 0) return [];
  // One query for the page's sellers: the first listing of each product.
  const listings = await getDb()
    .select({ productId: inventories.productId, sellerId: inventories.sellerId })
    .from(inventories)
    .where(inArray(inventories.productId, rows.map((r) => r.id)))
    .orderBy(asc(inventories.createdAt), asc(inventories.id));
  const sellerByProduct = new Map<string, string>();
  for (const l of listings) if (!sellerByProduct.has(l.productId)) sellerByProduct.set(l.productId, l.sellerId);
  const views = await withReviews(rows);
  return views.map((v) => ({ ...v, sellerId: sellerByProduct.get(v._id) ?? null }));
});

// Recompute a product's aggregate rating from its NON-hidden reviews (same rule
// as before: rounded to one decimal). Used by add-review and moderation so a
// hidden review never skews the average or the count.
export const recomputeRating = async (tx: Conn, productId: string) => {
  const [{ count, avg }] = await tx
    .select({
      count: sql<number>`count(*)::int`,
      avg: sql<number>`coalesce(avg(${productReviews.rating}), 0)::float8`,
    })
    .from(productReviews)
    .where(and(eq(productReviews.productId, productId), eq(productReviews.hidden, false)));
  const rating = Math.round(avg * 10) / 10;
  await tx
    .update(products)
    .set({ numReviews: count, rating, updatedAt: sql`now()` })
    .where(eq(products.id, productId));
  return { count, avg: rating };
};

/** Lock the product row for this transaction, or throw "Product does not exists". */
const lockProduct = async (tx: Conn, productId: string) => {
  if (!isUuid(productId)) throw new Error("Product does not exists");
  const [row] = await tx.select({ id: products.id }).from(products).where(eq(products.id, productId)).for("update");
  if (!row) throw new Error("Product does not exists");
};

const productExists = async (productId: string) => {
  if (!isUuid(productId)) return false;
  const [row] = await getDb().select({ id: products.id }).from(products).where(eq(products.id, productId)).limit(1);
  return Boolean(row);
};

// Append a buyer review to a product and recompute its aggregate rating — the
// write path the storefront review form posts to.
export const addReview = guardDb(
  async (productId: string, review: { author?: string; rating?: number; text?: string }) => {
    const rating = Math.max(0, Math.min(5, Math.floor(Number(review.rating) || 0)));
    const author = String(review.author || "Anonymous").trim() || "Anonymous";
    const text = String(review.text || "").trim();

    // was findById → reviews.push → recompute in JS → save()
    return getDb().transaction(async (tx) => {
      await lockProduct(tx, productId);
      const [row] = await tx.insert(productReviews).values({ productId, author, rating, text }).returning();
      const { count, avg } = await recomputeRating(tx, productId);
      return {
        rating: avg,
        numReviews: count,
        review: { id: row.id, author: row.author, rating: row.rating, text: row.text, date: row.date },
      };
    });
  },
);

// ─── REVIEW REPLIES & MODERATION ────────────────────────────────────────────
export interface SellerReviewRow {
  productId: string;
  productName: string;
  productImage?: string;
  // Was `index` (array position); reviews now have their own id (spec §6).
  id: string;
  author: string;
  rating: number;
  text: string;
  date: Date;
  reply?: Reply | null;
  hidden: boolean;
  reportedCount: number;
}

const REVIEW_NOT_FOUND = () => new Error("REVIEW_NOT_FOUND");

// A seller replies to a review on one of their own products. Ownership is
// verified against the inventory the seller carries.
export const replyToReview = guardDb(
  async (productId: string, reviewId: string, body: string, sellerId: string) => {
    // was Inventory.exists({ productId, sellerId })
    const [owns] = isUuid(productId)
      ? await getDb()
          .select({ id: inventories.id })
          .from(inventories)
          .where(and(eq(inventories.productId, productId), eq(inventories.sellerId, String(sellerId ?? ""))))
          .limit(1)
      : [];
    if (!owns) throw new Error("FORBIDDEN");

    const text = stripNul(body || "").trim();
    if (!text) throw new Error("EMPTY_REPLY");

    if (!(await productExists(productId))) throw new Error("Product does not exists");
    if (!isUuid(reviewId)) throw REVIEW_NOT_FOUND();

    // was reviews[index].reply = { … }; save()
    const [row] = await getDb()
      .update(productReviews)
      .set({ replyBody: text, replyAuthor: "Shop", replyAt: sql`now()` })
      .where(and(eq(productReviews.productId, productId), eq(productReviews.id, reviewId)))
      .returning();
    if (!row) throw REVIEW_NOT_FOUND();
    return toReviewView(row);
  },
);

// Admin hides/unhides a review. Unhiding also clears its report flags.
export const moderateReview = guardDb(async (productId: string, reviewId: string, hidden: boolean) =>
  getDb().transaction(async (tx) => {
    await lockProduct(tx, productId);
    if (!isUuid(reviewId)) throw REVIEW_NOT_FOUND();
    const [row] = await tx
      .update(productReviews)
      .set(hidden ? { hidden: true } : { hidden: false, reportedCount: 0 })
      .where(and(eq(productReviews.productId, productId), eq(productReviews.id, reviewId)))
      .returning();
    if (!row) throw REVIEW_NOT_FOUND();
    await recomputeRating(tx, productId);
    return toReviewView(row);
  }),
);

// Any buyer can flag a review; this surfaces it in the admin moderation queue.
// One atomic UPDATE, so concurrent reports all count (Mongo read-modify-save could lose one).
export const reportReview = guardDb(async (productId: string, reviewId: string) => {
  const [row] =
    isUuid(productId) && isUuid(reviewId)
      ? await getDb()
          .update(productReviews)
          .set({ reportedCount: sql`${productReviews.reportedCount} + 1` })
          .where(and(eq(productReviews.productId, productId), eq(productReviews.id, reviewId)))
          .returning({ reportedCount: productReviews.reportedCount })
      : [];
  if (row) return { reportedCount: row.reportedCount };
  if (!(await productExists(productId))) throw new Error("Product does not exists");
  throw REVIEW_NOT_FOUND();
});

const toSellerRow = (r: typeof productReviews.$inferSelect, p: { name: string; imageUrl: string | null }): SellerReviewRow => ({
  productId: r.productId,
  productName: p.name,
  ...(p.imageUrl !== null ? { productImage: p.imageUrl } : {}),
  id: r.id,
  author: r.author,
  rating: r.rating,
  text: r.text,
  date: r.date,
  reply: toReply(r),
  hidden: r.hidden,
  reportedCount: r.reportedCount,
});

// All reviews across the products a seller carries (incl. hidden + reported),
// each tagged with its product and review id so the seller can reply.
export const listSellerReviews = guardDb(async (sellerId: string): Promise<SellerReviewRow[]> => {
  // A NUL byte can't be a stored seller id (and would make Postgres throw).
  if (String(sellerId ?? "").includes("\u0000")) return [];
  const rows = await getDb()
    .select({ review: productReviews, name: products.name, imageUrl: products.imageUrl })
    .from(productReviews)
    .innerJoin(products, eq(products.id, productReviews.productId))
    .where(
      sql`exists (select 1 from ${inventories} i where i.product_id = ${productReviews.productId} and i.seller_id = ${String(sellerId ?? "")})`,
    )
    .orderBy(desc(productReviews.date), asc(productReviews.id));
  return rows.map((r) => toSellerRow(r.review, r));
});

// Reported (or already-hidden) reviews across the whole catalogue — the admin
// moderation queue, most reported first.
export const listReportedReviews = guardDb(async (): Promise<SellerReviewRow[]> => {
  const rows = await getDb()
    .select({ review: productReviews, name: products.name, imageUrl: products.imageUrl })
    .from(productReviews)
    .innerJoin(products, eq(products.id, productReviews.productId))
    .where(or(gt(productReviews.reportedCount, 0), eq(productReviews.hidden, true)))
    .orderBy(desc(productReviews.reportedCount), desc(productReviews.date), asc(productReviews.id));
  return rows.map((r) => toSellerRow(r.review, r));
});

// Catalog counts by moderation status — feeds the admin dashboard headline stats.
export const getProductStats = guardDb(async () => {
  // was aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }])
  const rows = await getDb()
    .select({ status: products.status, count: sql<number>`count(*)::int` })
    .from(products)
    .groupBy(products.status);
  const byStatus: Record<string, number> = {};
  let total = 0;
  for (const r of rows) {
    byStatus[r.status] = r.count;
    total += r.count;
  }
  return {
    total,
    pending: byStatus.pending ?? 0,
    approved: byStatus.approved ?? 0,
    rejected: byStatus.rejected ?? 0,
  };
});

export const setProductStatus = guardDb(async (productId: string, status: string, reason?: string) => {
  if (!(PRODUCT_STATUSES as readonly string[]).includes(status)) {
    throw new Error("INVALID_STATUS");
  }
  if (!isUuid(productId)) throw new Error("Product does not exists");
  // was findByIdAndUpdate(id, { status, rejectionReason }, { new: true })
  const [row] = await getDb()
    .update(products)
    .set({
      status: status as ProductStatus,
      // A reason only makes sense while rejected; otherwise the key disappears.
      rejectionReason: status === "rejected" ? stripNul(reason) : null,
      updatedAt: sql`now()`,
    })
    .where(eq(products.id, productId))
    .returning();
  if (!row) throw new Error("Product does not exists");
  return (await withReviews([row]))[0];
});
