import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb, pingDb } from "../db/client";
import { userActivities } from "../db/schema";

before(setupTestDb);
beforeEach(() => resetTables("user_activities"));
after(teardownTestDb);

test("pingDb is true against the test database", async () => {
  assert.equal(await pingDb(), true);
});

test("migrations created the activity table", async () => {
  const res = await getDb().execute(
    sql`select table_name from information_schema.tables
        where table_schema = 'public' and table_name not like '\\_\\_%' order by table_name`,
  );
  assert.deepEqual(
    res.rows.map((r) => (r as { table_name: string }).table_name),
    ["user_activities"],
  );
});

test("user_activities rejects an unknown activity", async () => {
  await assert.rejects(
    getDb().insert(userActivities).values({ userId: "u", activity: "like" as any }),
  );
});

test("metadata defaults to an empty object", async () => {
  const [row] = await getDb()
    .insert(userActivities)
    .values({ userId: "u", activity: "view" })
    .returning();
  assert.deepEqual(row.metadata, {});
  assert.equal(row.productId, null);
});

test("pool sets statement and lock timeouts", async () => {
  const r = await getDb().execute(
    sql`select current_setting('statement_timeout') as s, current_setting('lock_timeout') as l`,
  );
  assert.deepEqual(r.rows[0], { s: "10s", l: "5s" });
});
