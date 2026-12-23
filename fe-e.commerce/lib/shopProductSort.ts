// Sort options of the shop products page. The keys are internal; the page
// shows a translated label per key, so the order never depends on the language.

export const SORT_KEYS = ["nameAsc", "nameDesc", "priceAsc", "priceDesc", "stockAsc"] as const;

export type ShopProductSort = (typeof SORT_KEYS)[number];

export const DEFAULT_SORT: ShopProductSort = "nameAsc";

export interface SortableProduct {
  name: string;
  price: number;
  stock: number;
}

/** A sorted copy. An unknown key leaves the order as given. */
export function sortShopProducts<T extends SortableProduct>(rows: readonly T[], sort: ShopProductSort): T[] {
  const list = [...rows];
  switch (sort) {
    case "nameAsc":
      return list.sort((a, b) => a.name.localeCompare(b.name));
    case "nameDesc":
      return list.sort((a, b) => b.name.localeCompare(a.name));
    case "priceAsc":
      return list.sort((a, b) => a.price - b.price);
    case "priceDesc":
      return list.sort((a, b) => b.price - a.price);
    case "stockAsc":
      return list.sort((a, b) => a.stock - b.stock);
    default:
      return list;
  }
}
