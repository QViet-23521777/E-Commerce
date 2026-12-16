process.env.DATABASE_URL = "postgres://nobody:nobody@127.0.0.1:1/none";
process.env.INTERNAL_SECRET ??= "test-secret";

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { closeDb, pingDb } from "../db/client";
import { creditWallet, getOrCreateWallet, getPointsHistory } from "../services/wallet.service";
import { Hono } from "hono";
import walletRouter from "../routes/wallet.routes";
import { getPaymentForUser, listOrdersForBuyer } from "../services/payment.service";

after(closeDb);

const leaks = (err: any) => {
  assert.ok(!/Failed query|params:|select |127\.0\.0\.1|ECONNREFUSED/i.test(err.message), err.message);
  return true;
};

test("a database outage never leaks SQL, params or host", async () => {
  await assert.rejects(getOrCreateWallet("u1"), leaks);
  await assert.rejects(getPointsHistory("u1"), leaks);
  await assert.rejects(listOrdersForBuyer("u1"), leaks);
  await assert.rejects(getPaymentForUser("order-x", "u1"), leaks);
  await assert.rejects(creditWallet("u1", 1), leaks);
  await assert.rejects(getOrCreateWallet("u1"), { message: "Database unavailable" });
});

test("wallet routes answer a clean 400, not a bare 500", async () => {
  const app = new Hono().route("/api/wallets", walletRouter);
  const headers = { "x-internal-secret": process.env.INTERNAL_SECRET!, "x-user-id": "u1" };
  for (const path of ["/api/wallets/me", "/api/wallets/me/points"]) {
    const res = await app.request(path, { headers });
    assert.equal(res.status, 400, path);
    assert.equal(((await res.json()) as any).message, "Database unavailable", path);
  }
});

test("pingDb reports false when the database is unreachable", async () => {
  assert.equal(await pingDb(), false);
});
