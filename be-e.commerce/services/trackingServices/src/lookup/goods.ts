export type Goods = { name: string; image: string | null; quantity: number };
type Lookup = (orderIds: string[]) => Promise<Record<string, Goods[]>>;

let override: Lookup | null = null;

// What was bought never changes, so each order is asked about once.
const known = new Map<string, Goods[]>();
const MAX_KNOWN = 2000;
const MAX_ASKED = 200;

/** Tests swap the payment-service call for a stub; null restores it. */
export const setGoodsLookup = (fn: Lookup | null) => {
  override = fn;
  known.clear();
};

const fromPayments: Lookup = async (orderIds) => {
  const base = process.env.PAYMENT_SERVICE_URL ?? "http://localhost:3005";
  const res = await fetch(`${base}/internal/orders/goods?ids=${orderIds.map(encodeURIComponent).join(",")}`, {
    headers: { "x-internal-secret": process.env.INTERNAL_SECRET ?? "" },
    signal: AbortSignal.timeout(2000),
  });
  if (!res.ok) throw new Error(`payment answered ${res.status}`); // i18n-ignore logged only
  return ((await res.json()) as { data: Record<string, Goods[]> }).data;
};

/** What is in these orders. An order is left out when nothing is known of it, or payment-service does not answer. */
export const goodsOf = async (orderIds: string[]): Promise<Record<string, Goods[]>> => {
  const missing = [...new Set(orderIds)].filter((id) => !known.has(id)).slice(0, MAX_ASKED);
  if (missing.length > 0) {
    try {
      const found = await (override ?? fromPayments)(missing);
      if (known.size + missing.length > MAX_KNOWN) known.clear();
      for (const id of missing) if (found[id]?.length) known.set(id, found[id]);
    } catch (e) {
      console.error("[tracking] goods lookup failed:", (e as Error).message);
    }
  }
  return Object.fromEntries(orderIds.flatMap((id) => (known.has(id) ? [[id, known.get(id)!]] : [])));
};
