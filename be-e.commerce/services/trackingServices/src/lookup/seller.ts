type Lookup = (sellerId: string) => Promise<string>;

let override: Lookup | null = null;

// Test hook: replace the user-service call.
export const setSellerAddressLookup = (fn: Lookup | null) => {
  override = fn;
};

// Seller shop address, or "" on any failure (the caller falls back to a default hub).
export const sellerAddress = async (sellerId: string): Promise<string> => {
  if (override) return override(sellerId);
  try {
    const base = process.env.USER_SERVICE_URL ?? "http://localhost:3001";
    const res = await fetch(`${base}/api/sellers/${encodeURIComponent(sellerId)}/public`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return "";
    const body = (await res.json()) as { data?: { address?: unknown } };
    return typeof body?.data?.address === "string" ? body.data.address : "";
  } catch {
    return "";
  }
};
