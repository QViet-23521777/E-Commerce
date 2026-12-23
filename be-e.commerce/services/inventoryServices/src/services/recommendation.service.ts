// Personal recommendations: user signals from activity-service, scored against
// an in-memory index of the catalogue, products re-read from the database.
import { and, eq, inArray, sql } from "drizzle-orm";
import { config } from "../config";
import { getDb } from "../db/client";
import { guardDb, isUuid } from "../db/pgErrors";
import { inventories, products } from "../db/schema";
import { ProductView, ownedFilter, withReviews } from "./product.view";
import { buildIndex, recommend, type CatalogIndex, type Signal } from "./recommendation.score";

const ACTIVITY_TIMEOUT_MS = 1000;
const INDEX_TTL_MS = 5 * 60 * 1000;
const RECENT_LIMIT = 10;
const ALSO_BOUGHT_POOL = 20; // the most activity-service returns

type SignalsReply = {
  items: { activity: "view" | "click" | "buy"; productId: string; count: number; lastAt: string }[];
  searches: { keyword: string; count: number; lastAt: string }[];
  purchased: string[];
};
export type HomeRecommendations = { source: "personal" | "none"; recommended: ProductView[]; recentlyViewed: ProductView[] };

const approved = eq(products.status, "approved");
const inStock = sql`(select coalesce(sum(i.quantity), 0) from ${inventories} i where i.product_id = ${products.id}) > 0`;

const askActivity = async (path: string): Promise<any> => {
  const res = await fetch(`${config.activityServiceUrl}${path}`, {
    headers: { "x-internal-secret": process.env.INTERNAL_SECRET ?? "" },
    signal: AbortSignal.timeout(ACTIVITY_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`activity-service answered ${res.status}`); // i18n-ignore logged only
  return res.json();
};

// ─── Catalogue index ────────────────────────────────────────────────────────
let cached: { index: CatalogIndex; builtAt: number } | null = null;
let building: Promise<CatalogIndex> | null = null;

/** Tests only: the next request builds the index again. */
export const resetRecommendationIndex = () => {
  cached = null;
  building = null;
};

// Sold-out products stay in: a user's history may still point at them.
const loadIndex = guardDb(async () =>
  buildIndex(
    await getDb()
      .select({
        id: products.id,
        name: products.name,
        description: products.description,
        type: products.type,
        numPurchases: products.numPurchases,
      })
      .from(products)
      .where(and(approved, ownedFilter)),
  ),
);

const getIndex = async (): Promise<CatalogIndex> => {
  if (cached && Date.now() - cached.builtAt < INDEX_TTL_MS) return cached.index;
  // Requests arriving together share one build.
  building ??= loadIndex()
    .then((index) => {
      cached = { index, builtAt: Date.now() };
      return index;
    })
    .finally(() => {
      building = null;
    });
  try {
    return await building;
  } catch (error) {
    if (!cached) throw error;
    console.error("[recommend] index refresh failed, using the old one:", (error as Error).message);
    return cached.index;
  }
};

// ─── Products ───────────────────────────────────────────────────────────────
const loadSellableIds = guardDb(async () => {
  const rows = await getDb().select({ id: products.id }).from(products).where(and(approved, inStock));
  return new Set(rows.map((r) => r.id));
});

/** Approved products in the order of `ids`; unknown ids are skipped. */
const loadProducts = guardDb(async (ids: string[], onlyInStock: boolean): Promise<ProductView[]> => {
  if (ids.length === 0) return [];
  const rows = await getDb()
    .select()
    .from(products)
    .where(and(approved, inArray(products.id, ids), onlyInStock ? inStock : undefined));
  const byId = new Map((await withReviews(rows)).map((p) => [p._id, p]));
  return ids.flatMap((id) => byId.get(id) ?? []);
});

/** Never throws: the home page must work without recommendations. */
export const getHomeRecommendations = async (userId: string, limit: number): Promise<HomeRecommendations> => {
  try {
    const reply: SignalsReply = await askActivity(`/internal/signals/${encodeURIComponent(userId)}`);
    // Ids come from another service as free text; a non-uuid would make
    // Postgres reject the whole query.
    const items = reply.items.filter((i) => isUuid(i.productId));
    const signals: Signal[] = [
      ...items.map((i) => ({ ...i, lastAt: new Date(i.lastAt) })),
      ...reply.searches.map((s) => ({ ...s, activity: "search" as const, lastAt: new Date(s.lastAt) })),
    ];
    if (signals.length === 0) return { source: "none", recommended: [], recentlyViewed: [] };

    const viewed = items.filter((i) => i.activity === "view").map((i) => i.productId).slice(0, RECENT_LIMIT);
    const [index, sellable, recentlyViewed] = await Promise.all([getIndex(), loadSellableIds(), loadProducts(viewed, false)]);
    const ids = recommend(index, {
      signals,
      exclude: new Set([...reply.purchased, ...viewed]),
      sellable,
      limit,
      now: new Date(),
    });
    const recommended = await loadProducts(ids, true);
    const source = recommended.length + recentlyViewed.length > 0 ? "personal" : "none";
    return { source, recommended, recentlyViewed };
  } catch (error) {
    console.error("[recommend] home failed:", (error as Error).message);
    return { source: "none", recommended: [], recentlyViewed: [] };
  }
};

/** "Customers also bought", as full products. Never throws. */
export const getAlsoBoughtProducts = async (productId: string, limit: number): Promise<ProductView[]> => {
  try {
    const { data } = await askActivity(
      `/api/activities/also-bought/${encodeURIComponent(productId)}?limit=${ALSO_BOUGHT_POOL}`,
    );
    return (await loadProducts((data as string[]).filter(isUuid), true)).slice(0, limit);
  } catch (error) {
    console.error("[recommend] also-bought failed:", (error as Error).message);
    return [];
  }
};
