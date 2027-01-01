import { shortOrderId } from "./orderCode.ts";
import { needsHub } from "./redelivery.ts";

// Pure helpers for the hub staff parcel list (/hub): short ids, filters, counts
// and the actions a multi-selection can take together.

type Listed = {
  orderId: string;
  status: string;
  nextActions: readonly string[];
  recipient?: string | null;
  address?: string | null;
  attempts?: number;
  carrier?: unknown;
  dispatch?: unknown;
};

/** A filter beside the statuses: parcels only the hub can move on. */
export const NEEDS_HUB = "needs_hub";

/** Lower case without accents, for searching. */
export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();

/** Parcels per status, plus `all` and, when there are any, those that need the hub. */
export function statusCounts(items: readonly Listed[]): Record<string, number> {
  const counts: Record<string, number> = { all: items.length };
  for (const s of items) counts[s.status] = (counts[s.status] ?? 0) + 1;
  const waiting = items.filter(needsHub).length;
  if (waiting > 0) counts[NEEDS_HUB] = waiting;
  return counts;
}

/** Status filter ("all" or missing = every status) and a search over order id, recipient and address. */
export function filterHubShipments<T extends Listed>(
  items: readonly T[],
  opts: { status?: string; query?: string },
): T[] {
  const q = fold(opts.query?.trim() ?? "");
  return items.filter((s) => {
    if (opts.status === NEEDS_HUB ? !needsHub(s) : opts.status && opts.status !== "all" && s.status !== opts.status) return false;
    if (!q) return true;
    return fold([s.orderId, shortOrderId(s.orderId), s.recipient ?? "", s.address ?? ""].join(" ")).includes(q);
  });
}

/** Actions every selected parcel allows right now, in the order of the first one. */
export function commonActions<A extends string>(items: readonly { nextActions: readonly A[] }[]): A[] {
  if (items.length === 0) return [];
  return items[0].nextActions.filter((a) => items.every((s) => s.nextActions.includes(a)));
}
