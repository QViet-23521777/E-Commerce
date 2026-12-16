import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { carts, CartItem, orderSnapshots } from "../db/schema";
import { guardDb, hasNul } from "../db/pgErrors";
import { ValidationError } from "../utils/text";

type ICartItem = CartItem;

export type CartView = {
  items: ICartItem[];
  couponCode: string | null;
};

const EMPTY: CartView = { items: [], couponCode: null };

// Strip to the known item fields and coerce qty so a malformed client payload
// can't write junk into the document.
// Whole number in [min, MAX_SAFE_INTEGER]; non-finite input ("1e400" →
// Infinity) falls back, since jsonb would store Infinity as null (C1).
const finiteInt = (v: unknown, fallback: number, min: number) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.floor(n), min), Number.MAX_SAFE_INTEGER);
};

const ITEM_TEXT = ["productId", "name", "image", "variant", "inventoryId", "sellerId"] as const;

const sanitizeItem = (raw: any): ICartItem | null => {
  if (!raw || typeof raw.productId !== "string" || !raw.productId.trim()) {
    return null;
  }
  // Postgres text (and jsonb) rejects NUL: a 400, not a 500 (T2).
  if (ITEM_TEXT.some((k) => hasNul(raw[k]))) throw new ValidationError("Invalid cart item");
  const qty = finiteInt(raw.qty, 1, 1);
  return {
    productId: raw.productId,
    name: typeof raw.name === "string" ? raw.name : "",
    image: typeof raw.image === "string" ? raw.image : "",
    price: finiteInt(raw.price, 0, 0),
    qty,
    variant: typeof raw.variant === "string" ? raw.variant : undefined,
    inventoryId: typeof raw.inventoryId === "string" ? raw.inventoryId : undefined,
    sellerId: typeof raw.sellerId === "string" ? raw.sellerId : undefined,
  };
};

const sanitizeItems = (raw: any): ICartItem[] => {
  if (!Array.isArray(raw)) return [];
  const out: ICartItem[] = [];
  for (const r of raw) {
    const item = sanitizeItem(r);
    if (item) out.push(item);
  }
  return out;
};

const ITEM_KEYS = [
  "productId",
  "name",
  "image",
  "price",
  "qty",
  "variant",
  "inventoryId",
  "sellerId",
] as const;

// jsonb stores object keys in its own order (shortest first), so rebuild each
// item in the original field order and drop absent optional fields.
const toItem = (raw: ICartItem): ICartItem => {
  const out: Record<string, unknown> = {};
  for (const k of ITEM_KEYS) {
    if (raw[k] !== undefined) out[k] = raw[k];
  }
  return out as ICartItem;
};

const toView = (doc: { items: ICartItem[]; couponCode: string | null } | null | undefined): CartView => {
  if (!doc) return { ...EMPTY };
  return { items: (doc.items ?? []).map(toItem), couponCode: doc.couponCode ?? null };
};

/** The user's current cart (empty view if none stored yet). */
const cleanCoupon = (raw: unknown): string | null => {
  if (hasNul(raw)) throw new ValidationError("Invalid coupon code");
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
};

export const getCart = guardDb(async (userId: string): Promise<CartView> => {
  const [row] = await getDb().select().from(carts).where(eq(carts.userId, userId)).limit(1);
  return toView(row);
});

// Insert-or-overwrite the user's single cart row (user_id is unique).
const upsertCart = async (userId: string, items: ICartItem[], couponCode: string | null) => {
  const [row] = await getDb()
    .insert(carts)
    .values({ userId, items, couponCode })
    .onConflictDoUpdate({
      target: carts.userId,
      // $onUpdate doesn't fire on upsert — set the DB clock explicitly.
      set: { items, couponCode, updatedAt: sql`now()` },
    })
    .returning();
  return row;
};

/** Replace the whole cart with the supplied state. */
export const replaceCart = guardDb(async (
  userId: string,
  rawItems: any,
  rawCoupon: any,
): Promise<CartView> => {
  const items = sanitizeItems(rawItems);
  const couponCode = cleanCoupon(rawCoupon);
  return toView(await upsertCart(userId, items, couponCode));
});

/** Clear the cart (items + coupon). */
export const clearCart = guardDb(async (userId: string): Promise<CartView> => {
  await upsertCart(userId, [], null);
  return { ...EMPTY };
});

/**
 * Merge a set of local (guest) items into the account's stored cart, summing
 * quantities for items that share a productId. Used right after login so a
 * guest never loses what they added before signing in. The incoming coupon
 * only fills an empty slot — an existing account coupon wins.
 */
export const mergeCart = guardDb(async (
  userId: string,
  rawItems: any,
  rawCoupon: any,
): Promise<CartView> => {
  const incoming = sanitizeItems(rawItems);
  const incomingCoupon = cleanCoupon(rawCoupon);

  // Read-modify-write in one transaction with the cart row locked, so two
  // concurrent merges (e.g. login in two tabs) can't overwrite each other.
  const row = await getDb().transaction(async (tx) => {
    await tx.insert(carts).values({ userId }).onConflictDoNothing({ target: carts.userId });
    const [existing] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, userId))
      .for("update");

    const byId = new Map<string, ICartItem>();
    for (const it of existing?.items ?? []) {
      byId.set(it.productId, { ...it });
    }
    for (const it of incoming) {
      const prev = byId.get(it.productId);
      if (prev) {
        // Sum quantities; keep the freshest metadata from the incoming item.
        byId.set(it.productId, { ...prev, ...it, qty: prev.qty + it.qty });
      } else {
        byId.set(it.productId, it);
      }
    }

    const couponCode = existing?.couponCode ?? incomingCoupon;
    const [updated] = await tx
      .update(carts)
      .set({ items: Array.from(byId.values()), couponCode })
      .where(eq(carts.userId, userId))
      .returning();
    return updated;
  });
  return toView(row);
});

// ── Order snapshots ──────────────────────────────────────────────────────────

export type SnapshotInput = {
  orderId: string;
  items: any;
  subtotal: number;
  discount: number;
  couponCode?: string;
  total: number;
  method: "wallet" | "momo";
  createdAt?: string;
};

// VND amount: non-negative integer that fits a bigint column (Infinity or
// 1e21 would make Postgres reject the row).
const money = (v: unknown) =>
  Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(Number(v) || 0)));

export const saveSnapshot = guardDb(async (userId: string, input: SnapshotInput) => {
  if (hasNul(input.orderId)) throw new ValidationError("Invalid orderId");
  const orderId = String(input.orderId || "").trim();
  if (!orderId) return null;
  if (hasNul(input.couponCode)) throw new ValidationError("Invalid coupon code");
  // Was String(5) → "5": a non-string coupon is not a coupon (T7).
  const couponCode =
    typeof input.couponCode === "string" && input.couponCode ? input.couponCode : null;
  const fields = {
    items: sanitizeItems(input.items),
    subtotal: money(input.subtotal),
    discount: money(input.discount),
    total: money(input.total),
    method: (input.method === "momo" ? "momo" : "wallet") as "wallet" | "momo",
  };
  const [row] = await getDb()
    .insert(orderSnapshots)
    .values({ userId, orderId, ...fields, couponCode })
    .onConflictDoUpdate({
      target: [orderSnapshots.userId, orderSnapshots.orderId],
      set: {
        ...fields,
        // A re-save without a coupon keeps the stored one (Mongoose dropped
        // undefined keys from $set).
        couponCode: sql`coalesce(excluded.coupon_code, ${orderSnapshots.couponCode})`,
        updatedAt: sql`now()`,
      },
    })
    .returning();
  return row;
});

export const getSnapshot = guardDb(async (userId: string, orderId: string) => {
  // A NUL id can never match a row.
  if (hasNul(orderId)) return null;
  const [row] = await getDb()
    .select()
    .from(orderSnapshots)
    .where(
      and(
        eq(orderSnapshots.userId, userId),
        eq(orderSnapshots.orderId, String(orderId).trim()),
      ),
    )
    .limit(1);
  if (!row) return null;
  return {
    orderId: row.orderId,
    items: row.items.map(toItem),
    subtotal: row.subtotal,
    discount: row.discount,
    // undefined (not null) so the key is dropped from JSON, as with Mongo.
    couponCode: row.couponCode ?? undefined,
    total: row.total,
    method: row.method,
    createdAt: row.createdAt,
  };
});
