import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb, pingDb } from "../db/client";
import { conversations, messages } from "../db/schema";
import { isUuid } from "../db/pgErrors";

before(setupTestDb);
after(teardownTestDb);

test("pingDb is true against the test database", async () => {
  assert.equal(await pingDb(), true);
});

test("migrations created the two chat tables", async () => {
  const res = await getDb().execute(
    sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
  );
  const names = res.rows.map((r) => (r as { table_name: string }).table_name);
  assert.deepEqual(
    names.filter((n) => !n.startsWith("__")),
    ["conversations", "messages"],
  );
});

test("deleting a conversation cascades to its messages", async () => {
  const [conv] = await getDb()
    .insert(conversations)
    .values({ buyerId: `b-${Date.now()}`, shopId: "s-cascade" })
    .returning();
  await getDb()
    .insert(messages)
    .values({ conversationId: conv.id, senderRole: "buyer", senderId: conv.buyerId, text: "x" });
  await getDb().delete(conversations).where(eq(conversations.id, conv.id));
  const res = await getDb().execute(
    sql`select count(*)::int as n from messages where conversation_id = ${conv.id}`,
  );
  assert.equal((res.rows[0] as { n: number }).n, 0);
});

test("isUuid accepts a uuid and rejects an ObjectId", () => {
  assert.equal(isUuid("0192e4a0-7b1c-7cde-8f00-000000000000"), true);
  assert.equal(isUuid("000000000000000000000000"), false);
  assert.equal(isUuid(undefined), false);
});

test("pool sets statement and lock timeouts", async () => {
  const r = await getDb().execute(
    sql`select current_setting('statement_timeout') as s, current_setting('lock_timeout') as l`,
  );
  assert.deepEqual(r.rows[0], { s: "10s", l: "5s" });
});
