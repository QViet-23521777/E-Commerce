// Shop names live in user-service; the search keeps a short-lived copy.
import { config } from "../config";
import { foldText } from "./search.query";

const TIMEOUT_MS = 1000;
const TTL_MS = 5 * 60 * 1000;
const RETRY_MS = 30 * 1000;

export type Shop = { id: string; folded: string };

let shops: Shop[] = [];
let nextLoadAt = 0;
let loading: Promise<void> | null = null;

/** Tests only: the next search asks user-service again. */
export const resetShopDirectory = () => {
  shops = [];
  nextLoadAt = 0;
  loading = null;
};

const load = async () => {
  try {
    const res = await fetch(`${config.userServiceUrl}/internal/shops`, {
      headers: { "x-internal-secret": process.env.INTERNAL_SECRET ?? "" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`user-service answered ${res.status}`); // i18n-ignore logged only
    const body = (await res.json()) as { data?: { id: string; name: string }[] };
    if (!Array.isArray(body.data)) throw new Error("unexpected shop list"); // i18n-ignore logged only
    shops = body.data.map((s) => ({ id: String(s.id), folded: foldText(s.name) }));
    nextLoadAt = Date.now() + TTL_MS;
  } catch (error) {
    // Search goes on without (or with the previous) shop names.
    console.error("[shopDirectory]", (error as Error).message);
    nextLoadAt = Date.now() + RETRY_MS;
  }
};

export const listShops = async (): Promise<Shop[]> => {
  if (Date.now() >= nextLoadAt) {
    loading ??= load().finally(() => {
      loading = null;
    });
    await loading;
  }
  return shops;
};
