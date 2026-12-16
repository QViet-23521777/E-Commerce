import { and, asc, eq, ilike, inArray, sql } from "drizzle-orm";
import { Conn, getDb } from "../db/client";
import { escapeLike, guardDb, isForeignKeyViolation, isUniqueViolation, isUuid, rethrowDb } from "../db/pgErrors";
import { inventories, products } from "../db/schema";
import { normalizeQuery } from "./product.services";
import { ProductView, withReviews } from "./product.view";

type InventoryRow = typeof inventories.$inferSelect;
type Item = { inventoryId: string; quantity: number };

/**
 * A stock quantity from a request: a whole number, > 0 (>= 0 when `allowZero`).
 * Was unchecked — a negative "buy" added stock, a fraction broke the integer column.
 */
export const assertQty = (q: unknown, allowZero = false): number => {
  const n = Number(q);
  if (typeof q === "boolean" || q === null || q === "" || !Number.isInteger(n) || n < (allowZero ? 0 : 1) || n > 2147483647) {
    throw new Error("Invalid quantity");
  }
  return n;
};

/** The listing as Mongo returned a loaded document (minus __v): `_id` first. */
const toInventoryView = (row: InventoryRow, productId: unknown = row.productId) => ({
  _id: row.id,
  name: row.name,
  sellerId: row.sellerId,
  productId,
  quantity: row.quantity,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

/** A freshly created listing: Mongo emitted the given fields first, then _id and timestamps. */
const toCreatedView = (row: InventoryRow) => ({
  name: row.name,
  sellerId: row.sellerId,
  productId: row.productId,
  quantity: row.quantity,
  _id: row.id,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const findRow = async (inventoryId: unknown, db: Conn = getDb()) => {
  if (!isUuid(inventoryId)) return null;
  const [row] = await db.select().from(inventories).where(eq(inventories.id, inventoryId)).limit(1);
  return row ?? null;
};

export const createInventory = async (sellerId: string, name: string, productId: string, quantity: number) => {
  try {
    // Mongo's `required` rejected a missing seller; String(undefined) would store "undefined".
    if (typeof sellerId !== "string" || !sellerId.trim() || sellerId.includes("\u0000")) {
      throw new Error("Missing required fields");
    }
    if (!isUuid(productId)) throw new Error("Product does not exists");
    const qty = assertQty(quantity, true);
    // was new Inventory({ … }).save()
    const [row] = await getDb()
      .insert(inventories)
      .values({
        // NUL bytes cannot be stored in text; drop them from the display name.
        name: normalizeQuery(String(name ?? "").replace(/\u0000/g, "")),
        sellerId,
        productId,
        quantity: qty,
      })
      .returning();
    return toCreatedView(row);
  } catch (err) {
    // B8: one listing per (seller, product).
    if (isUniqueViolation(err)) throw new Error("Inventory already exists for this product");
    if (isForeignKeyViolation(err)) throw new Error("Product does not exists");
    return rethrowDb(err);
  }
};

/** Listings with their product populated (was .populate("productId")). */
const withProducts = async (rows: InventoryRow[]) => {
  if (rows.length === 0) return [];
  const productRows = await getDb()
    .select()
    .from(products)
    .where(inArray(products.id, [...new Set(rows.map((r) => r.productId))]));
  const views = new Map<string, ProductView>((await withReviews(productRows)).map((v) => [v._id, v]));
  return rows.map((r) => toInventoryView(r, views.get(r.productId) ?? null));
};

export const getInventoryBySellerId = guardDb(async (sellerId: string) => {
  // A NUL byte can't be a stored seller id (and would make Postgres throw).
  if (String(sellerId ?? "").includes("\u0000")) return [];
  const rows = await getDb()
    .select()
    .from(inventories)
    .where(eq(inventories.sellerId, String(sellerId ?? "")))
    .orderBy(asc(inventories.createdAt), asc(inventories.id));
  return withProducts(rows);
});

export const updateInventoryQuantity = guardDb(async (inventoryId: string, quantity: number) => {
  const qty = assertQty(quantity, true);
  if (!isUuid(inventoryId)) throw new Error("Inventory not found");
  const [row] = await getDb()
    .update(inventories)
    .set({ quantity: qty, updatedAt: sql`now()` })
    .where(eq(inventories.id, inventoryId))
    .returning();
  if (!row) throw new Error("Inventory not found");
  return toInventoryView(row);
});

/** One conditional decrement — never below zero, safe under concurrent buyers. */
const decrement = async (db: Conn, inventoryId: string, qty: number) => {
  if (!isUuid(inventoryId)) return null;
  // was findOneAndUpdate({ _id, quantity: { $gte: q } }, { $inc: { quantity: -q } })
  const [row] = await db
    .update(inventories)
    .set({ quantity: sql`${inventories.quantity} - ${qty}`, updatedAt: sql`now()` })
    .where(and(eq(inventories.id, inventoryId), sql`${inventories.quantity} >= ${qty}`))
    .returning();
  return row ?? null;
};

const INT4_MAX = 2147483647;

const increment = async (db: Conn, inventoryId: string, qty: number) => {
  if (!isUuid(inventoryId)) return null;
  // was findByIdAndUpdate(id, { $inc: { quantity: q } }). The guard keeps the
  // sum inside the integer column: overflow used to fail as 22003 → 500 (I1).
  const [row] = await db
    .update(inventories)
    .set({ quantity: sql`${inventories.quantity} + ${qty}`, updatedAt: sql`now()` })
    .where(and(eq(inventories.id, inventoryId), sql`${inventories.quantity} <= ${INT4_MAX - qty}`))
    .returning();
  if (row) return row;
  // No row updated: either the listing is missing or the sum would overflow.
  if (await findRow(inventoryId, db)) throw new Error("Invalid quantity");
  return null;
};

/** Units per product for these stock rows; `sign` is 1 for a sale, -1 for a return. */
const unitsByProduct = (rows: { productId: string; quantity: number }[], sign: 1 | -1) => {
  const deltas = new Map<string, number>();
  for (const r of rows) deltas.set(r.productId, (deltas.get(r.productId) ?? 0) + sign * r.quantity);
  return deltas;
};

/**
 * Adds to products.numPurchases. Call it after every stock row of the
 * transaction: with stock rows first and products in id order, all
 * transactions lock in the same order. Clamped, so the counter can never be
 * the reason a purchase or a return fails.
 */
const addSold = async (tx: Conn, deltas: Map<string, number>) => {
  const ordered = [...deltas].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [productId, units] of ordered) {
    await tx
      .update(products)
      .set({
        numPurchases: sql`least(greatest(${products.numPurchases}::bigint + ${units}::bigint, 0), ${INT4_MAX}::bigint)::int`,
      })
      .where(eq(products.id, productId));
  }
};

export const buyProduct = guardDb(async (inventoryId: string, quantity: number) => {
  const qty = assertQty(quantity);
  return getDb().transaction(async (tx) => {
    const row = await decrement(tx, inventoryId, qty);
    if (!row) throw new Error("Insufficient inventory or Inventory not found");
    await addSold(tx, unitsByProduct([{ productId: row.productId, quantity: qty }], 1));
    return toInventoryView(row);
  });
});

/**
 * Validated batch, one entry per listing (repeats summed) in inventoryId order.
 * Every transaction then locks rows in the same order, so two orders holding
 * the same listings in opposite order can no longer deadlock (40P01 → 500).
 */
const lockOrder = (items: Item[]) => {
  const byId = new Map<string, number>();
  for (const i of items) {
    const q = assertQty(i?.quantity);
    const id = String(i?.inventoryId ?? "");
    byId.set(id, (byId.get(id) ?? 0) + q);
  }
  return [...byId.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([inventoryId, quantity]) => ({ inventoryId, quantity: assertQty(quantity) }));
};

/**
 * B5: the whole batch in ONE transaction — if any item is short, everything
 * rolls back (was item-by-item with a hand-written "restore" on failure).
 */
export const buyProductByList = guardDb(async (items: Item[]) => {
  const list = lockOrder(items);
  return getDb().transaction(async (tx) => {
    const results = [];
    const moved = [];
    for (const item of list) {
      const row = await decrement(tx, item.inventoryId, item.quantity);
      if (!row) throw new Error(`Insufficient inventory or not found for ${item.inventoryId}`);
      results.push(toInventoryView(row));
      moved.push({ productId: row.productId, quantity: item.quantity });
    }
    await addSold(tx, unitsByProduct(moved, 1));
    return results;
  });
});

export const restoreInventoryByList = guardDb(async (items: Item[]) => {
  const list = lockOrder(items);
  // Atomic too: a missing listing leaves every other one untouched.
  return getDb().transaction(async (tx) => {
    const results = [];
    const moved = [];
    for (const item of list) {
      const row = await increment(tx, item.inventoryId, item.quantity);
      if (!row) throw new Error(`Inventory not found for ${item.inventoryId}`);
      results.push(toInventoryView(row));
      moved.push({ productId: row.productId, quantity: item.quantity });
    }
    await addSold(tx, unitsByProduct(moved, -1));
    return results;
  });
});

export const restoreInventory = guardDb(async (inventoryId: string, quantity: number) => {
  const qty = assertQty(quantity);
  return getDb().transaction(async (tx) => {
    const row = await increment(tx, inventoryId, qty);
    if (!row) throw new Error("Inventory not found");
    await addSold(tx, unitsByProduct([{ productId: row.productId, quantity: qty }], -1));
    return toInventoryView(row);
  });
});

export const findInventoryById = guardDb(async (inventoryId: string) => {
  const row = await findRow(inventoryId);
  if (!row) throw new Error("Inventory not found");
  // was .populate("productId", "price name imageUrl"); `sale` added so payment
  // charges the same discounted price the storefront shows.
  const [p] = await getDb()
    .select({ id: products.id, name: products.name, price: products.price, sale: products.sale, imageUrl: products.imageUrl })
    .from(products)
    .where(eq(products.id, row.productId))
    .limit(1);
  const product = p
    ? { _id: p.id, name: p.name, price: p.price, sale: p.sale, ...(p.imageUrl !== null ? { imageUrl: p.imageUrl } : {}) }
    : null;
  return toInventoryView(row, product);
});

export const findInventoriesByName = guardDb(async (name: string) => {
  const q = String(name ?? "");
  // B6: literal match (was an unescaped $regex). NUL can't be stored → no match.
  const rows = q.includes("\u0000")
    ? []
    : await getDb()
        .select()
        .from(inventories)
        .where(ilike(inventories.name, `%${escapeLike(q)}%`))
        .orderBy(asc(inventories.createdAt), asc(inventories.id));
  if (!rows.length) throw new Error("Inventory not found");
  return rows.map((r) => toInventoryView(r));
});

export const checkInventory = guardDb(async (items: Item[]) => {
  for (const item of items) {
    const qty = assertQty(item.quantity);
    const row = await findRow(item.inventoryId);
    if (!row) throw new Error(`Inventory not found for ${item.inventoryId}`);
    if (row.quantity < qty) throw new Error(`Insufficient inventory for ${row.name}`);
  }
  return true;
});

export const deleteInventory = guardDb(async (inventoryId: string) => {
  if (!isUuid(inventoryId)) throw new Error("Inventory not found");
  const [row] = await getDb().delete(inventories).where(eq(inventories.id, inventoryId)).returning();
  if (!row) throw new Error("Inventory not found");
  return toInventoryView(row);
});

export const getShopByProductId = guardDb(async (productId: string) => {
  if (!isUuid(productId)) throw new Error("SHOP_NOT_FOUND");
  // was Inventory.findOne({ productId })
  const [inv] = await getDb()
    .select()
    .from(inventories)
    .where(eq(inventories.productId, productId))
    .orderBy(asc(inventories.createdAt), asc(inventories.id))
    .limit(1);
  if (!inv) throw new Error("SHOP_NOT_FOUND");
  // was find({ sellerId }).populate("productId") + a JS sum of numPurchases
  const [{ productCount, unitsSold }] = await getDb()
    .select({
      productCount: sql<number>`count(*)::int`,
      unitsSold: sql<number>`coalesce(sum(${products.numPurchases}), 0)::int`,
    })
    .from(inventories)
    .leftJoin(products, eq(products.id, inventories.productId))
    .where(eq(inventories.sellerId, inv.sellerId));
  return { sellerId: inv.sellerId, inventoryId: inv.id, productCount, unitsSold };
});
