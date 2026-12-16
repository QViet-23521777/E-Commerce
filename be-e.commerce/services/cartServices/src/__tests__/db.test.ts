import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb, pingDb } from "../db/client";
import { orderSnapshots } from "../db/schema";

before(setupTestDb);
after(teardownTestDb);

test("pingDb is true against the test database", async () => {
  assert.equal(await pingDb(), true);
});

test("migrations created the two cart tables", async () => {
  const res = await getDb().execute(
    sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
  );
  const names = res.rows.map((r) => (r as { table_name: string }).table_name);
  assert.deepEqual(
    names.filter((n) => !n.startsWith("__")),
    ["carts", "order_snapshots"],
  );
});

test("order_snapshots rejects a negative total", async () => {
  await assert.rejects(
    getDb().insert(orderSnapshots).values({ userId: "u1", orderId: "o1", total: -1 }),
  );
});

test("pool sets statement and lock timeouts", async () => {
  const r = await getDb().execute(
    sql`select current_setting('statement_timeout') as s, current_setting('lock_timeout') as l`,
  );
  assert.deepEqual(r.rows[0], { s: "10s", l: "5s" });
});
