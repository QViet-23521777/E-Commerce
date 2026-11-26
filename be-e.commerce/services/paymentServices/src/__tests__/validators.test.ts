import "./helpers/db";

import { test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { validateCreditWallet, validateRedeemPoints } from "../middleware/validatePayment";

const app = new Hono();
app.post("/credit", validateCreditWallet, (c) => c.json({ ok: true }));
app.post("/redeem", validateRedeemPoints, (c) => c.json({ ok: true }));

const post = (url: string, body: unknown) =>
  app.request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("credit amounts must be safe integers", async () => {
  for (const amount of [1.5, 1e300]) {
    const res = await post("/credit", { amount });
    assert.equal(res.status, 400, `amount ${amount}`);
    assert.ok(((await res.json()) as any).errors.includes("amount must be a positive integer"));
  }
  assert.equal((await post("/credit", { amount: 1000 })).status, 200);
});

test("redeem points must fit an integer column", async () => {
  const res = await post("/redeem", { points: 2147483648 });
  assert.equal(res.status, 400);
  assert.ok(((await res.json()) as any).errors.includes("points must be a positive integer"));
  assert.equal((await post("/redeem", { points: 100 })).status, 200);
});
