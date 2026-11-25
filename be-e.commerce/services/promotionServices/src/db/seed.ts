import "dotenv/config";
import { inArray, sql } from "drizzle-orm";
import { closeDb, getDb } from "./client";
import { runMigrations } from "./migrate";
import { promotionProducts, promotionRedemptions, promotions } from "./schema";

const DAY = 24 * 3600 * 1000;

const demoPromotions = () => {
  const now = Date.now();
  const startDate = new Date(now - 7 * DAY);
  const endDate = new Date(now + 90 * DAY);
  const common = { startDate, endDate, active: true, sellerId: null };
  return [
    {
      ...common,
      code: "FROST10",
      title: "Frost 10% Off",
      description: "10% off your entire order.",
      discountType: "percentage" as const,
      discountValue: 10,
      minOrderAmount: 0,
      maxDiscountAmount: 100000,
      usageLimit: null,
      usageLimitPerUser: null,
    },
    {
      ...common,
      code: "WELCOME50K",
      title: "Welcome ₫50,000",
      description: "₫50,000 off orders from ₫200,000.",
      discountType: "fixed" as const,
      discountValue: 50000,
      minOrderAmount: 200000,
      maxDiscountAmount: null,
      usageLimit: 1000,
      usageLimitPerUser: 5,
    },
    {
      ...common,
      code: "NORDIC25",
      title: "Nordic 25% Off",
      description: "25% off, up to ₫300,000.",
      discountType: "percentage" as const,
      discountValue: 25,
      minOrderAmount: 300000,
      maxDiscountAmount: 300000,
      usageLimit: null,
      usageLimitPerUser: null,
    },
  ];
};

const excluded = (column: string) => sql.raw(`excluded."${column}"`);

/**
 * Upsert the demo codes (was mongosh deleteMany + insertMany). Re-running
 * resets them: fresh window, usedCount 0, no product links, no redemptions.
 * Returns the number of codes written.
 */
export const seedPromotions = async (): Promise<number> =>
  getDb().transaction(async (tx) => {
    const rows = await tx
      .insert(promotions)
      .values(demoPromotions())
      .onConflictDoUpdate({
        target: promotions.code,
        set: {
          title: excluded("title"),
          description: excluded("description"),
          discountType: excluded("discount_type"),
          discountValue: excluded("discount_value"),
          minOrderAmount: excluded("min_order_amount"),
          maxDiscountAmount: excluded("max_discount_amount"),
          startDate: excluded("start_date"),
          endDate: excluded("end_date"),
          active: excluded("active"),
          usageLimit: excluded("usage_limit"),
          usageLimitPerUser: excluded("usage_limit_per_user"),
          sellerId: excluded("seller_id"),
          usedCount: 0,
          updatedAt: sql`now()`,
        },
      })
      .returning({ id: promotions.id });
    const ids = rows.map((r) => r.id);
    await tx.delete(promotionProducts).where(inArray(promotionProducts.promotionId, ids));
    await tx.delete(promotionRedemptions).where(inArray(promotionRedemptions.promotionId, ids));
    return rows.length;
  });

if (require.main === module) {
  runMigrations()
    .then(seedPromotions)
    .then((n) => console.log(`promotions seeded: ${n}`))
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exitCode = 1;
    })
    .finally(closeDb);
}
