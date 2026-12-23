import { config } from "../config";
import type { PinnedProduct } from "../db/schema";

const TIMEOUT_MS = 5000;

let fetcher: typeof fetch = (input, init) => fetch(input, init);
/** Swap fetch (tests); null restores the real one. */
export const setInventoryFetch = (f: typeof fetch | null): void => {
  fetcher = f ?? ((input, init) => fetch(input, init));
};

const base = () => (process.env.INVENTORY_SERVICE_URL ?? config.inventoryServiceUrl).replace(/\/$/, "");

/** GET a JSON body from inventory-service. 404 -> null; any other failure throws (the caller maps it to 503). */
async function getJson(path: string): Promise<any | null> {
  const res = await fetcher(`${base()}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`inventory-service responded ${res.status}`); // i18n-ignore caller maps to 503
  return res.json();
}

/**
 * GET /api/inventory/seller/:sellerId returns a bare array of
 * { _id, name, sellerId, productId, quantity, ... } where productId is the populated product
 * object ({ _id, ... }) or null; it answers 404 when the seller has no rows.
 */
async function inventoryIdFor(sellerId: string, productId: string): Promise<string | null> {
  const rows = await getJson(`/api/inventory/seller/${encodeURIComponent(sellerId)}`);
  if (!Array.isArray(rows)) return null;
  const hit = rows.find((r) => {
    const p = r?.productId;
    return (p && typeof p === "object" ? p._id : p) === productId;
  });
  return typeof hit?._id === "string" ? hit._id : null;
}

/** Same rule as the storefront product page (fe lib/products.ts toUIProduct): `sale` is a percent. */
export const effectivePrice = (price: unknown, sale: unknown): number => {
  const original = Number(price ?? 0);
  const pct = Number(sale ?? 0);
  return pct > 0 ? Math.round(original * (1 - pct / 100)) : original;
};

/**
 * The pinned-product snapshot for a product the seller really lists, or null when it is not theirs
 * (or does not exist / is not approved). Throws when inventory-service is unreachable.
 * GET /api/products/:id answers { success, data: { _id, name, price, sale, imageUrl?, ... } }.
 */
export async function resolvePinnedProduct(sellerId: string, productId: string): Promise<PinnedProduct | null> {
  const inventoryId = await inventoryIdFor(sellerId, productId);
  if (!inventoryId) return null;
  const body = await getJson(`/api/products/${encodeURIComponent(productId)}`);
  const p = body?.data;
  if (!p || String(p._id) !== productId) return null;
  return {
    productId,
    inventoryId,
    sellerId,
    name: String(p.name ?? ""),
    price: effectivePrice(p.price, p.sale),
    image: typeof p.imageUrl === "string" ? p.imageUrl.trim() : "",
  };
}
