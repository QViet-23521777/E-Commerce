import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { setupTestDb, teardownTestDb } from "./helpers/db";
import { sql } from "drizzle-orm";
import { getDb, pingDb } from "../db/client";
import { isUniqueViolation, isUuid, escapeLike } from "../db/pgErrors";

before(setupTestDb);
after(teardownTestDb);

test("pingDb is true against the test database", async () => {
  assert.equal(await pingDb(), true);
});

test("migrations created the three support tables", async () => {
  const res = await getDb().execute(
    sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
  );
  const names = res.rows.map((r) => (r as { table_name: string }).table_name);
  assert.deepEqual(
    names.filter((n) => !n.startsWith("__")),
    ["categories", "feedback", "seller_banks"],
  );
});

test("isUuid accepts uuidv7 and rejects ObjectId-shaped ids", () => {
  assert.equal(isUuid("0192f1a4-7b2c-7d3e-8f40-1a2b3c4d5e6f"), true);
  assert.equal(isUuid("65f1a2b3c4d5e6f708192a3b"), false);
  assert.equal(isUuid(undefined), false);
});

test("isUniqueViolation reads the code from the error or its cause", () => {
  assert.equal(isUniqueViolation({ code: "23505" }), true);
  assert.equal(isUniqueViolation({ cause: { code: "23505" } }), true);
  assert.equal(isUniqueViolation(new Error("x")), false);
});

test("escapeLike escapes LIKE wildcards", () => {
  assert.equal(escapeLike("50%_off\\"), "50\\%\\_off\\\\");
});

test("pool sets statement and lock timeouts", async () => {
  const r = await getDb().execute(
    sql`select current_setting('statement_timeout') as s, current_setting('lock_timeout') as l`,
  );
  assert.deepEqual(r.rows[0], { s: "10s", l: "5s" });
});
