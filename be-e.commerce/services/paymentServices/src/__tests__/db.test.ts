import { PAYMENT_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { getDb, pingDb } from "../db/client";
import { paymentItems, payments, wallets } from "../db/schema";
import { rethrowDb } from "../db/pgErrors";

before(setupTestDb);
beforeEach(() => resetTables(...PAYMENT_TABLES));
after(teardownTestDb);

const catchErr = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as any;
  }
  assert.fail("expected a rejection");
};

test("pingDb reaches the test database", async () => {
  assert.equal(await pingDb(), true);
});

test("the payment tables exist", async () => {
  const rows = await getDb().execute(
    sql`select table_name from information_schema.tables where table_schema = 'public' and table_name not like '%drizzle%' order by 1`,
  );
  assert.deepEqual(
    rows.rows.map((r: any) => r.table_name),
    ["outbox", "payment_items", "payments", "points_transactions", "wallets"],
  );
});

test("a negative wallet balance is rejected", async () => {
  const err = await catchErr(getDb().insert(wallets).values({ userId: "u1", balance: -1 }));
  assert.equal(err.cause?.code ?? err.code, "23514");
});

test("deleting a payment deletes its items", async () => {
  const [p] = await getDb()
    .insert(payments)
    .values({ userId: "u1", provider: "wallet", orderId: "O1", amount: 100, orderInfo: "x" })
    .returning();
  await getDb().insert(paymentItems).values({
    paymentId: p.id, position: 0, productId: "i1", name: "n", quantity: 1, unitPrice: 100, totalPrice: 100,
  });
  await getDb().delete(payments).where(eq(payments.id, p.id));
  assert.equal((await getDb().select().from(paymentItems)).length, 0);
});

test("pool sets statement and lock timeouts", async () => {
  const r = await getDb().execute(
    sql`select current_setting('statement_timeout') as s, current_setting('lock_timeout') as l`,
  );
  assert.deepEqual(r.rows[0], { s: "10s", l: "5s" });
});

test("rethrowDb keeps the code but drops the SQL", async () => {
  const raw = await catchErr(getDb().insert(wallets).values({ userId: "u1", balance: -1 }));
  const mapped = await catchErr(Promise.resolve().then(() => rethrowDb(raw)));
  assert.equal(mapped.code, "23514");
  assert.ok(!/insert|params:/i.test(mapped.message), mapped.message);

  const conn = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" });
  await assert.rejects(Promise.resolve().then(() => rethrowDb(conn)), { message: "Database unavailable" });
});

test("points and balance limits", async () => {
  await getDb().insert(wallets).values({ userId: "big", points: 3000000000, lifetimePoints: 3000000000 });
  const err = await catchErr(getDb().insert(wallets).values({ userId: "huge", balance: 9007199254740992 }));
  assert.equal(err.cause?.code ?? err.code, "23514");
});

test("pool allows 20 connections", () => {
  assert.equal((getDb() as any).$client.options.max, 20);
});
