process.env.DATABASE_URL = "postgres://nobody:nobody@127.0.0.1:1/none";

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { closeDb, pingDb } from "../db/client";
import { getOrCreateWallet, getPointsHistory } from "../services/wallet.service";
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
  await assert.rejects(getOrCreateWallet("u1"), { message: "Database unavailable" });
});

test("pingDb reports false when the database is unreachable", async () => {
  assert.equal(await pingDb(), false);
});
