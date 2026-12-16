import { PAYMENT_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { getDb } from "../db/client";
import { payments, wallets } from "../db/schema";
import {
  checkoutWithWallet,
  fetchWithTimeout,
  INVENTORY_TIMEOUT_MS,
} from "../services/payment.service";
import { findPayment } from "../services/payment.store";
import { creditWallet, findWallet } from "../services/wallet.service";
import { mockInventory, MockInventoryOptions } from "./helpers/fetchMock";

before(setupTestDb);
beforeEach(() => resetTables(...PAYMENT_TABLES));
after(teardownTestDb);

let inv: ReturnType<typeof mockInventory> | undefined;
afterEach(() => {
  inv?.restore();
  inv = undefined;
});

const shop = (over: Partial<MockInventoryOptions> = {}): MockInventoryOptions => ({
  inventories: { inv1: { price: 50000, name: "Cup", sellerId: "s1", quantity: 10 } },
  ...over,
});
const twoCups = { items: [{ productId: "inv1", quantity: 2 }], shippingAddress: { fullName: "B" } };
const balance = async (u = "u1") => (await findWallet(u))?.balance;

test("wallet checkout pays, deducts stock and awards points", async () => {
  inv = mockInventory(shop());
  await creditWallet("u1", 200000);
  const res: any = await checkoutWithWallet("u1", twoCups);
  assert.equal(res.status, "paid");
  assert.equal(res.partnerCode, "WALLET");
  assert.equal(res.resultCode, 0);
  assert.equal(res.message, "Thanh toán bằng ví thành công");
  assert.equal(res.items[0].sellerId, "s1");
  assert.ok(res.paidAt);
  assert.equal(await balance(), 100000);
  assert.equal(inv.stock.inv1, 8);
  assert.equal((await findPayment({ orderId: res.orderId }))!.pointsAwarded, 100);
  assert.equal((await findWallet("u1"))!.points, 100);
});

test("insufficient balance fails before touching stock", async () => {
  inv = mockInventory(shop());
  await creditWallet("u1", 1000);
  await assert.rejects(checkoutWithWallet("u1", twoCups), { message: "Insufficient balance" });
  assert.equal(inv.calls.buy, 0);
});

test("inventory failure leaves the wallet untouched", async () => {
  inv = mockInventory(shop({ failBuy: true }));
  await creditWallet("u1", 200000);
  await assert.rejects(checkoutWithWallet("u1", twoCups));
  assert.equal(await balance(), 200000);
  assert.equal((await getDb().select().from(payments)).length, 0);
});

test("two checkouts racing for the last money", async () => {
  inv = mockInventory(shop({ barrier: { buy: 2 } }));
  await creditWallet("u1", 100000);
  const r = await Promise.allSettled([checkoutWithWallet("u1", twoCups), checkoutWithWallet("u1", twoCups)]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  const lost = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
  assert.equal(lost.reason.message, "Insufficient balance");
  assert.equal(await balance(), 0);
  assert.equal(inv.calls.buy, 2);
  assert.equal(inv.calls.restore, 1);
  assert.equal(inv.stock.inv1, 8);
  assert.equal((await getDb().select().from(payments)).length, 1);

  // Both inventory calls go through the timeout wrapper.
  assert.equal(INVENTORY_TIMEOUT_MS, 20000);
  for (const init of [...inv.inits.buy, ...inv.inits.restore]) {
    assert.ok(init.signal instanceof AbortSignal);
  }
});

test("amount-only checkout skips inventory", async () => {
  inv = mockInventory(shop());
  await creditWallet("u1", 200000);
  const res: any = await checkoutWithWallet("u1", { amount: 150000 });
  assert.deepEqual(res.items, []);
  assert.equal(inv.calls.buy, 0);
  assert.equal(await balance(), 50000);
});

test("failed checkout creates no wallet", async () => {
  inv = mockInventory(shop());
  await assert.rejects(checkoutWithWallet("nobody", twoCups), { message: "Insufficient balance" });
  assert.equal((await getDb().select().from(wallets)).length, 0);
});

test("fetchWithTimeout aborts a hung call", async () => {
  const h = mock.method(globalThis, "fetch", ((_url: string, init: RequestInit) =>
    new Promise((_resolve, reject) => {
      init.signal!.addEventListener("abort", () =>
        reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
      );
    })) as unknown as typeof fetch);
  try {
    await assert.rejects(fetchWithTimeout("http://inventory/x", {}, 50), { name: "AbortError" });
  } finally {
    h.mock.restore();
  }
});

test("a deleted catalog product is a clean 400", async () => {
  inv = mockInventory({ inventories: { inv1: { price: 1, name: "Gone", quantity: 5, deletedProduct: true } } });
  await creditWallet("u1", 1000);
  await assert.rejects(checkoutWithWallet("u1", { items: [{ productId: "inv1", quantity: 1 }] }), {
    message: "Product not found",
  });
  assert.equal(inv.calls.buy, 0);
});

test("order lines carry the sale price the storefront charged", async () => {
  // Annibale Colombo Sofa: 62.660.331 đ, 14% off → 53.887.885 đ (Math.round, as the FE).
  inv = mockInventory({ inventories: { sofa: { price: 62660331, sale: 14, name: "Sofa", sellerId: "s1", quantity: 5 } } });
  await creditWallet("u1", 200000000);
  const res: any = await checkoutWithWallet("u1", { items: [{ productId: "sofa", quantity: 2 }] });
  assert.equal(res.items[0].unitPrice, 53887885);
  assert.equal(res.items[0].totalPrice, 107775770);
  assert.equal(res.amount, 107775770, "without a client amount the charge is the sale subtotal");
});

test("a purchase is recorded with the catalogue product id, not the listing id", async () => {
  inv = mockInventory({ inventories: { inv1: { price: 50000, name: "Cup", sellerId: "s1", quantity: 10, catalogId: "prod1" } } });
  await creditWallet("u1", 200000);
  await checkoutWithWallet("u1", twoCups);
  assert.deepEqual(inv.activities, [{ userId: "u1", activity: "buy", productId: "prod1" }]);
});

test("an item without a catalogue id is sold but not recorded as activity", async () => {
  inv = mockInventory({ inventories: { inv1: { price: 50000, name: "Cup", sellerId: "s1", quantity: 10, catalogId: "" } } });
  await creditWallet("u1", 200000);
  const res: any = await checkoutWithWallet("u1", twoCups);
  assert.equal(res.status, "paid");
  assert.deepEqual(inv.activities, []);
});
