import { asc, count, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { categories } from "../db/schema";
import { guardDb, hasNul, isUuid } from "../db/pgErrors";
import { ValidationError } from "../utils/text";

// `order` is an integer column: fractions and values past int32 used to reach
// Postgres and fail as 500 (S1). Numeric strings ("3") still work as before.
const parseOrder = (v: unknown): number => {
  if (v === undefined || v === null || v === "") return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 2147483647) {
    throw new ValidationError("order must be an integer");
  }
  return n;
};

const rejectNul = (...values: unknown[]) => {
  if (values.some(hasNul)) throw new ValidationError("Invalid category");
};

// The real product taxonomy (capitalized `type` strings the catalog filters on).
// Categories are seeded from this so the managed list starts consistent with the
// actual inventory; admins can then add/edit/remove freely.
const SEED_CATEGORIES = [
  { label: "Electronics", slug: "electronics", iconName: "Monitor", productType: "Electronics", order: 0 },
  { label: "Fashion", slug: "fashion", iconName: "ShoppingBag", productType: "Fashion", order: 1 },
  { label: "Kitchenware", slug: "kitchenware", iconName: "UtensilsCrossed", productType: "Kitchenware", order: 2 },
  { label: "Decor", slug: "decor", iconName: "Home", productType: "Decor", order: 3 },
];

const slugify = (s: string) =>
  String(s)
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");

type CategoryRow = typeof categories.$inferSelect;

const view = (row: CategoryRow) => ({
  id: row.id,
  label: row.label,
  slug: row.slug,
  iconName: row.iconName,
  productType: row.productType,
  order: row.order,
});

/** Seed the four catalog categories once, if the table is empty. */
export const seedCategories = async () => {
  const [{ n }] = await getDb().select({ n: count() }).from(categories);
  if (n > 0) return;
  await getDb().insert(categories).values(SEED_CATEGORIES);
  console.log("[support] seeded default categories");
};

/** All categories, ordered. Public (storefront + admin read it). */
export const listCategories = guardDb(async () => {
  const rows = await getDb()
    .select()
    .from(categories)
    .orderBy(asc(categories.order), asc(categories.createdAt), asc(categories.id));
  return rows.map(view);
});

export const createCategory = guardDb(async (input: {
  label?: string;
  slug?: string;
  iconName?: string;
  productType?: string;
  order?: number;
}) => {
  rejectNul(input.label, input.slug, input.iconName, input.productType);
  const order = parseOrder(input.order);
  const label = String(input.label || "").trim();
  if (!label) return null;
  const slug = (input.slug && slugify(input.slug)) || slugify(label);
  // e.g. an all-Vietnamese label like "Đồ" slugifies to "" — reject, don't store it.
  if (!slug) return null;
  const [row] = await getDb()
    .insert(categories)
    .values({
      label,
      slug,
      iconName: String(input.iconName || "ShoppingBag"),
      productType: String(input.productType || label).trim(),
      order,
    })
    .returning();
  return view(row);
});

export const updateCategory = guardDb(async (
  id: string,
  patch: { label?: string; iconName?: string; productType?: string; order?: number },
) => {
  rejectNul(patch.label, patch.iconName, patch.productType);
  const set: Partial<typeof categories.$inferInsert> = {};
  if (typeof patch.label === "string" && patch.label.trim()) {
    set.label = patch.label.trim();
    set.slug = slugify(patch.label);
  }
  if (typeof patch.iconName === "string") set.iconName = patch.iconName;
  if (typeof patch.productType === "string") set.productType = patch.productType.trim();
  if (patch.order !== undefined) set.order = parseOrder(patch.order);
  if (Object.keys(set).length === 0) return null;
  if (!isUuid(id)) return null;

  const [row] = await getDb()
    .update(categories)
    .set(set)
    .where(eq(categories.id, id))
    .returning();
  return row ? view(row) : null;
});

export const deleteCategory = guardDb(async (id: string) => {
  if (!isUuid(id)) return false;
  const rows = await getDb()
    .delete(categories)
    .where(eq(categories.id, id))
    .returning({ id: categories.id });
  return rows.length > 0;
});
