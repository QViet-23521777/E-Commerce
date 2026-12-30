import { shortOrderId } from "./orderCode.ts";

// Sort options and tab/search filter of the shop orders page. The keys are
// internal; the page shows a translated label per key, so neither the order nor
// the matches depend on the language.

export const ORDER_SORT_KEYS = ["newest", "oldest", "totalDesc", "totalAsc"] as const;

export type ShopOrderSort = (typeof ORDER_SORT_KEYS)[number];

export const DEFAULT_ORDER_SORT: ShopOrderSort = "newest";

export interface SortableOrder {
  id: string;
  total: number;
}

export interface FilterableOrder {
  id: string;
  customer: string;
  items: readonly { name: string }[];
  status: string;
}

/** A sorted copy. An unknown key leaves the order as given. */
export function sortShopOrders<T extends SortableOrder>(rows: readonly T[], sort: ShopOrderSort): T[] {
  const list = [...rows];
  switch (sort) {
    case "newest":
      return list.sort((a, b) => b.id.localeCompare(a.id));
    case "oldest":
      return list.sort((a, b) => a.id.localeCompare(b.id));
    case "totalDesc":
      return list.sort((a, b) => b.total - a.total);
    case "totalAsc":
      return list.sort((a, b) => a.total - b.total);
    default:
      return list;
  }
}

/**
 * Orders of one tab ("all" or a status code) whose id, buyer or item names
 * contain the search text. Raw order data only, never translated labels.
 */
export function filterShopOrders<T extends FilterableOrder>(rows: readonly T[], tab: string, search: string): T[] {
  const q = search.trim().toLowerCase();
  return rows
    .filter((o) => tab === "all" || o.status === tab)
    .filter(
      (o) =>
        q === "" ||
        o.id.toLowerCase().includes(q) ||
        shortOrderId(o.id).toLowerCase().includes(q) ||
        o.customer.toLowerCase().includes(q) ||
        o.items.some((i) => i.name.toLowerCase().includes(q)),
    );
}
