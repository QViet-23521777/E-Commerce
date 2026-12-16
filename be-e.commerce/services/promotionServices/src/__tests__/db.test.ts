import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb, pingDb } from "../db/client";
import { promotionProducts, promotionRedemptions, promotions } from "../db/schema";

const row = {
  code: "SALE",
  title: "T",
  discountType: "percentage" as const,
  discountValue: 10,
  startDate: new Date("2026-01-01"),
  endDate: new Date("2027-01-01"),
};
const count = async (table: string) => {
  const res = await getDb().execute(sql.raw(`select count(*)::int as n from ${table}`));
  return (res.rows[0] as { n: number }).n;
};

before(setupTestDb);
beforeEach(() => resetTables("promotion_redemptions", "promotion_products", "promotions"));
after(teardownTestDb);

test("pingDb is true against the test database", async () => {
  assert.equal(await pingDb(), true);
});

test("migrations created the three promotion tables", async () => {
  const res = await getDb().execute(
    sql`select table_name from information_schema.tables
        where table_schema = 'public' and table_name not like '\\_\\_%' order by table_name`,
  );
  assert.deepEqual(
    res.rows.map((r) => (r as { table_name: string }).table_name),
    ["promotion_products", "promotion_redemptions", "promotions"],
  );
});

test("promotions rejects endDate before startDate", async () => {
  await assert.rejects(
    getDb()
      .insert(promotions)
      .values({ ...row, endDate: new Date("2025-01-01") }),
  );
});

test("deleting a promotion cascades to products and redemptions", async () => {
  const [p] = await getDb().insert(promotions).values(row).returning();
  await getDb().insert(promotionProducts).values({ promotionId: p.id, productId: "p1", position: 0 });
  await getDb().insert(promotionRedemptions).values({ promotionId: p.id, userId: "u1", count: 1 });
  await getDb().delete(promotions).where(eq(promotions.id, p.id));
  assert.equal(await count("promotion_products"), 0);
  assert.equal(await count("promotion_redemptions"), 0);
});

test("pool sets statement and lock timeouts", async () => {
  const r = await getDb().execute(
    sql`select current_setting('statement_timeout') as s, current_setting('lock_timeout') as l`,
  );
  assert.deepEqual(r.rows[0], { s: "10s", l: "5s" });
});

test("rejects negative limits", async () => {
  for (const extra of [{ maxDiscountAmount: -1 }, { usageLimit: -1 }, { usageLimitPerUser: -1 }]) {
    let code: string | undefined;
    try {
      await getDb().insert(promotions).values({ ...row, code: `NEG${Object.keys(extra)[0]}`, ...extra });
    } catch (e: any) {
      code = e.cause?.code ?? e.code;
    }
    assert.equal(code, "23514", JSON.stringify(extra));
  }
});
