import { asc, count, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { categories } from "../db/schema";
import { isUuid } from "../db/pgErrors";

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
export const listCategories = async () => {
  const rows = await getDb()
    .select()
    .from(categories)
    .orderBy(asc(categories.order), asc(categories.createdAt), asc(categories.id));
  return rows.map(view);
};

export const createCategory = async (input: {
  label?: string;
  slug?: string;
  iconName?: string;
  productType?: string;
  order?: number;
}) => {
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
      order: Number(input.order) || 0,
    })
    .returning();
  return view(row);
};

export const updateCategory = async (
  id: string,
  patch: { label?: string; iconName?: string; productType?: string; order?: number },
) => {
  const set: Partial<typeof categories.$inferInsert> = {};
  if (typeof patch.label === "string" && patch.label.trim()) {
    set.label = patch.label.trim();
    set.slug = slugify(patch.label);
  }
  if (typeof patch.iconName === "string") set.iconName = patch.iconName;
  if (typeof patch.productType === "string") set.productType = patch.productType.trim();
  if (patch.order !== undefined) set.order = Number(patch.order) || 0;
  if (Object.keys(set).length === 0) return null;
  if (!isUuid(id)) return null;

  const [row] = await getDb()
    .update(categories)
    .set(set)
    .where(eq(categories.id, id))
    .returning();
  return row ? view(row) : null;
};

export const deleteCategory = async (id: string) => {
  if (!isUuid(id)) return false;
  const rows = await getDb()
    .delete(categories)
    .where(eq(categories.id, id))
    .returning({ id: categories.id });
  return rows.length > 0;
};
