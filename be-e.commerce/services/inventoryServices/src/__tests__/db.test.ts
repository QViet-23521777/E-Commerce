import { INVENTORY_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { getDb, pingDb } from "../db/client";
import { rethrowDb } from "../db/pgErrors";
import { inventories, productReviews, products } from "../db/schema";
import { makeInventory, makeProduct, makeReview } from "./helpers/fixtures";

before(setupTestDb);
beforeEach(() => resetTables(...INVENTORY_TABLES));
after(teardownTestDb);

test("pingDb is true", async () => {
  assert.equal(await pingDb(), true);
});

test("migrations created the three inventory tables", async () => {
  const res = await getDb().execute(
    sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
  );
  assert.deepEqual(
    res.rows.map((r) => r.table_name),
    ["inventories", "product_reviews", "products"],
  );
});

test("pg_trgm is installed", async () => {
  const res = await getDb().execute(sql`select 1 from pg_extension where extname = 'pg_trgm'`);
  assert.equal(res.rows.length, 1);
});

test("a negative stock quantity is rejected", async () => {
  const p = await makeProduct();
  await assert.rejects(getDb().insert(inventories).values({ productId: p.id, sellerId: "s1", name: "n", quantity: -1 }));
});

test("one listing per seller and product", async () => {
  const p = await makeProduct();
  await makeInventory(p.id, "s1");
  await assert.rejects(makeInventory(p.id, "s1"));
  await makeInventory(p.id, "s2");
});

test("deleting a product removes its reviews", async () => {
  const p = await makeProduct();
  await makeReview(p.id);
  await getDb().delete(products).where(eq(products.id, p.id));
  assert.equal((await getDb().select().from(productReviews)).length, 0);
});

test("pool sets statement and lock timeouts", async () => {
  const res = await getDb().execute(
    sql`select current_setting('statement_timeout') as s, current_setting('lock_timeout') as l`,
  );
  assert.equal(res.rows[0].s, "10s");
  assert.equal(res.rows[0].l, "5s");
});

test("rethrowDb keeps the code but drops the SQL", async () => {
  const p = await makeProduct();
  await makeInventory(p.id, "s1");
  let caught: unknown;
  try {
    await makeInventory(p.id, "s1");
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, "duplicate listing should fail");
  assert.throws(
    () => rethrowDb(caught),
    (e: Error & { code?: string }) => {
      assert.equal(e.code, "23505");
      assert.ok(!/insert|params:/i.test(e.message), e.message);
      return true;
    },
  );
  const connErr = Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432"), { code: "ECONNREFUSED" });
  assert.throws(() => rethrowDb(connErr), { message: "Database unavailable" });
});
