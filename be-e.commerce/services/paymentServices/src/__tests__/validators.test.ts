import "./helpers/db";

import { test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import {
  validateCreateMomoPayment,
  validateCreditWallet,
  validateRedeemPoints,
} from "../middleware/validatePayment";

const app = new Hono();
app.post("/credit", validateCreditWallet, (c) => c.json({ ok: true }));
app.post("/redeem", validateRedeemPoints, (c) => c.json({ ok: true }));
app.post("/create", validateCreateMomoPayment, (c) => c.json({ ok: true }));

const createErrors = async (body: unknown) => {
  const res = await post("/create", body);
  assert.equal(res.status, 400, JSON.stringify(body));
  return ((await res.json()) as any).errors as string[];
};

test("validator rejects fractional amounts", async () => {
  assert.ok((await createErrors({ amount: 1000.5 })).includes("amount must be a positive integer"));
  assert.ok((await createErrors({ amount: 1e300 })).includes("amount must be a positive integer"));
  assert.equal((await post("/create", { amount: 1000 })).status, 200);
});

test("validator rejects non-string and NUL fields", async () => {
  assert.ok((await createErrors({ amount: 1000, orderInfo: 5 })).includes("orderInfo must be a string without NUL"));
  assert.ok(
    (await createErrors({ items: [{ productId: "a\u0000", quantity: 1 }] })).includes(
      "items[0].productId must be a string without NUL",
    ),
  );
  assert.ok((await createErrors({ amount: 1000, shippingAddress: "x" })).includes("shippingAddress must be an object"));
  assert.ok(
    (await createErrors({ amount: 1000, shippingAddress: { fullName: "a\u0000" } })).includes(
      "shippingAddress.fullName must be a string without NUL",
    ),
  );
  assert.ok((await createErrors({ amount: 1000, shippingMethod: 3 })).includes("shippingMethod must be a string without NUL"));
  assert.equal(
    (await post("/create", { amount: 1000, shippingAddress: { fullName: "B", city: "HCM" }, orderInfo: "x" })).status,
    200,
  );
});

test("validator checks the map pin", async () => {
  const withPin = (pin: Record<string, unknown>) => ({ amount: 1000, shippingAddress: { city: "HCM", ...pin } });
  assert.equal((await post("/create", withPin({ lat: 10.77, lng: 106.7 }))).status, 200);
  assert.ok(
    (await createErrors(withPin({ lat: 10.77 }))).includes("shippingAddress.lat and lng must be given together"),
  );
  assert.ok(
    (await createErrors(withPin({ lng: 106.7 }))).includes("shippingAddress.lat and lng must be given together"),
  );
  assert.equal((await createErrors(withPin({ lat: 91, lng: 106.7 }))).length > 0, true);
  assert.equal((await createErrors(withPin({ lat: 10, lng: 181 }))).length > 0, true);
  assert.equal((await createErrors(withPin({ lat: "10", lng: 106 }))).length > 0, true);
});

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
