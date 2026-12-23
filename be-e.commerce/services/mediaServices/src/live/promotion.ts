import { config } from "../config";

const TIMEOUT_MS = 5000;

export type VoucherInput = {
  sessionId: string;
  sellerId: string;
  active: boolean;
  discountType: "percentage" | "fixed";
  discountValue: number;
  minOrderAmount?: number;
  maxDiscountAmount?: number;
  usageLimit?: number;
  code?: string;
};

/** Talks to promotion-service's /internal/live-vouchers. Every failure throws. */
export interface PromotionClient {
  /** Replaces the session's voucher; resolves to its code. */
  createVoucher(input: VoucherInput): Promise<string>;
  /** Succeeds (200) even when the session has no voucher. */
  setActive(sessionId: string, active: boolean): Promise<void>;
}

/** Turns the session voucher off in promotion. Injectable so tests need no network. */
export interface VoucherDeactivator {
  deactivate(sessionId: string): Promise<void>;
}

/** A non-2xx answer from promotion-service; 409 on create means the chosen code is taken. */
export class PromotionHttpError extends Error {
  constructor(readonly status: number) {
    super(`promotion-service responded ${status}`);
    this.name = "PromotionHttpError";
  }
}

let fetcher: typeof fetch = (input, init) => fetch(input, init);
/** Swap fetch (tests); null restores the real one. */
export const setPromotionFetch = (f: typeof fetch | null): void => {
  fetcher = f ?? ((input, init) => fetch(input, init));
};

const base = () => (process.env.PROMOTION_SERVICE_URL ?? config.promotionServiceUrl).replace(/\/$/, "");

async function post(path: string, body: unknown): Promise<any> {
  const res = await fetcher(`${base()}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-internal-secret": process.env.INTERNAL_SECRET ?? "" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new PromotionHttpError(res.status);
  return res.json();
}

export const httpPromotionClient: PromotionClient = {
  async createVoucher(input) {
    const json = await post("/internal/live-vouchers", input);
    const code = json?.data?.code;
    if (typeof code !== "string" || !code) throw new Error("promotion-service returned no code"); // i18n-ignore logged only
    return code;
  },
  async setActive(sessionId, active) {
    await post(`/internal/live-vouchers/${encodeURIComponent(sessionId)}/active`, { active });
  },
};

let client: PromotionClient = httpPromotionClient;
/** Swap the client (tests); null restores the real one. */
export const setPromotionClient = (c: PromotionClient | null): void => {
  client = c ?? httpPromotionClient;
};
export const getPromotionClient = (): PromotionClient => client;

const defaultDeactivator: VoucherDeactivator = { deactivate: (id) => getPromotionClient().setActive(id, false) };
let deactivator: VoucherDeactivator = defaultDeactivator;
export const setVoucherDeactivator = (d: VoucherDeactivator | null): void => {
  deactivator = d ?? defaultDeactivator;
};
export const getVoucherDeactivator = (): VoucherDeactivator => deactivator;
