import { PAYMENT_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { getDb } from "../db/client";
import { pointsTransactions, wallets } from "../db/schema";
import {
  creditWallet,
  debitWallet,
  earnPoints,
  findWallet,
  getOrCreateWallet,
  getPointsHistory,
  redeemPoints,
} from "../services/wallet.service";

before(setupTestDb);
beforeEach(() => resetTables(...PAYMENT_TABLES));
after(teardownTestDb);

const history = () => getDb().select().from(pointsTransactions);

test("getOrCreateWallet creates once", async () => {
  const [a, b] = await Promise.all([getOrCreateWallet("u"), getOrCreateWallet("u")]);
  assert.equal(a.id, b.id);
  const rows = await getDb().select().from(wallets);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].balance, 0);
  assert.equal(rows[0].points, 0);
});

test("findWallet only reads", async () => {
  assert.equal(await findWallet("nobody"), null);
  assert.equal((await getDb().select().from(wallets)).length, 0);
  await creditWallet("u", 5);
  assert.equal((await findWallet("u"))?.balance, 5);
});

test("credit and debit", async () => {
  const w = await creditWallet("u", 1000);
  assert.equal(w.balance, 1000);
  assert.equal((await debitWallet("u", 400)).balance, 600);
  await assert.rejects(debitWallet("u", 601), { message: "Insufficient balance" });
  await assert.rejects(debitWallet("ghost", 1), { message: "Insufficient balance" });
  await assert.rejects(creditWallet("u", 0), { message: "amount must be a positive number" });
  await assert.rejects(creditWallet("u", -5), { message: "amount must be a positive number" });
});

test("concurrent debits never go negative", async () => {
  await creditWallet("u", 1000);
  const r = await Promise.allSettled([debitWallet("u", 400), debitWallet("u", 400), debitWallet("u", 400)]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 2);
  assert.equal((await findWallet("u"))?.balance, 200);
});

test("earnPoints writes one history row", async () => {
  const w = await earnPoints("u", 12, "O1");
  assert.equal(w.points, 12);
  assert.equal(w.lifetimePoints, 12);
  const h = await history();
  assert.equal(h.length, 1);
  assert.equal(h[0].type, "earn");
  assert.equal(h[0].note, "Earned from order O1");
  assert.equal(h[0].orderId, "O1");

  const same = await earnPoints("u", 0);
  assert.equal(same.points, 12);
  assert.equal((await history()).length, 1);
});

test("redeemPoints rules", async () => {
  await assert.rejects(redeemPoints("u", 50), { message: "Minimum redemption is 100 points" });
  await assert.rejects(redeemPoints("u", 150), { message: "Points must be redeemed in multiples of 100" });
  await assert.rejects(redeemPoints("u", 1.5), { message: "points must be a positive integer" });
  await earnPoints("u", 250, "O1");
  const w = await redeemPoints("u", 200);
  assert.equal(w.points, 50);
  assert.equal(w.balance, 2000);
  assert.equal(w.lifetimePoints, 250);
  const r = (await history()).find((t) => t.type === "redeem")!;
  assert.equal(r.valueVnd, 2000);
  assert.equal(r.note, "Redeemed 200 points for 2000 VND wallet credit");
});

test("concurrent redeems", async () => {
  await earnPoints("u", 100);
  const r = await Promise.allSettled([redeemPoints("u", 100), redeemPoints("u", 100)]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  const lost = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
  assert.equal(lost.reason.message, "Insufficient points");
  assert.equal((await history()).filter((t) => t.type === "redeem").length, 1);
});

test("history is newest first and limited", async () => {
  await earnPoints("u", 1, "A");
  await earnPoints("u", 2, "B");
  await earnPoints("u", 3, "C");
  assert.deepEqual((await getPointsHistory("u")).map((t) => t.orderId), ["C", "B", "A"]);
  assert.equal((await getPointsHistory("u", 2)).length, 2);
  assert.equal((await getPointsHistory("u", 0)).length, 3);
  assert.equal((await getPointsHistory("u", -1)).length, 1);
});

test("huge or fractional amounts are rejected before SQL", async () => {
  for (const p of [creditWallet("u", 1.5), creditWallet("u", 1e300), debitWallet("u", 1e300)]) {
    await assert.rejects(p, { message: "amount must be a positive number" });
  }
});

test("credit past the safe-integer limit is rejected", async () => {
  await creditWallet("u", Number.MAX_SAFE_INTEGER);
  await assert.rejects(creditWallet("u", 1), { message: "Balance limit exceeded" });
  assert.equal((await findWallet("u"))?.balance, Number.MAX_SAFE_INTEGER);
});
