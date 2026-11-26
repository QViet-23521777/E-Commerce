import { eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { sellerBanks } from "../db/schema";
import { guardDb, hasNul } from "../db/pgErrors";
import { ValidationError } from "../utils/text";

type SellerBankRow = typeof sellerBanks.$inferSelect;

const view = (row: SellerBankRow | undefined) =>
  row
    ? {
        sellerId: row.sellerId,
        bankName: row.bankName,
        accountNo: row.accountNo,
        updatedAt: row.updatedAt,
      }
    : { sellerId: "", bankName: "", accountNo: "" };

/** The seller's bank profile (empty shell if none saved yet). */
export const getSellerBank = guardDb(async (sellerId: string) => {
  // A NUL id can never match a row (and Postgres text rejects it).
  if (hasNul(sellerId)) return view(undefined);
  const [row] = await getDb()
    .select()
    .from(sellerBanks)
    .where(eq(sellerBanks.sellerId, sellerId))
    .limit(1);
  return view(row);
});

/** Upsert the seller's bank profile. */
export const saveSellerBank = guardDb(async (
  sellerId: string,
  input: { bankName?: string; accountNo?: string },
) => {
  if ([sellerId, input.bankName, input.accountNo].some(hasNul)) {
    throw new ValidationError("Invalid bank details");
  }
  const fields = {
    bankName: String(input.bankName || "").trim(),
    accountNo: String(input.accountNo || "").trim(),
  };
  const [row] = await getDb()
    .insert(sellerBanks)
    .values({ sellerId, ...fields })
    // $onUpdate does not fire on upserts — set updatedAt explicitly, from the
    // DB clock (same clock as the insert default) rather than the app clock.
    .onConflictDoUpdate({
      target: sellerBanks.sellerId,
      set: { ...fields, updatedAt: sql`now()` },
    })
    .returning();
  return view(row);
});
