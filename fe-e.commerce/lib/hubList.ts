// Pure helpers for the hub staff parcel list (/hub): short ids, filters, counts
// and the actions a multi-selection can take together.

type Listed = {
  orderId: string;
  status: string;
  nextActions: readonly string[];
  recipient?: string | null;
  address?: string | null;
};

/** "#" and the last 8 characters: enough to tell parcels apart on one hub's list. */
export function shortOrderId(orderId: string): string {
  return `#${orderId.slice(-8)}`;
}

/** Lower case without accents, for searching. */
export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();

/** Parcels per status, plus `all`. */
export function statusCounts(items: readonly Listed[]): Record<string, number> {
  const counts: Record<string, number> = { all: items.length };
  for (const s of items) counts[s.status] = (counts[s.status] ?? 0) + 1;
  return counts;
}

/** Status filter ("all" or missing = every status) and a search over order id, recipient and address. */
export function filterHubShipments<T extends Listed>(
  items: readonly T[],
  opts: { status?: string; query?: string },
): T[] {
  const q = fold(opts.query?.trim() ?? "");
  return items.filter((s) => {
    if (opts.status && opts.status !== "all" && s.status !== opts.status) return false;
    if (!q) return true;
    return fold([s.orderId, s.recipient ?? "", s.address ?? ""].join(" ")).includes(q);
  });
}

/** Actions every selected parcel allows right now, in the order of the first one. */
export function commonActions<A extends string>(items: readonly { nextActions: readonly A[] }[]): A[] {
  if (items.length === 0) return [];
  return items[0].nextActions.filter((a) => items.every((s) => s.nextActions.includes(a)));
}
