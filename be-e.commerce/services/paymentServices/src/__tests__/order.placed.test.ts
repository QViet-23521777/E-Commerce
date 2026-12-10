import { PAYMENT_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { getDb } from "../db/client";
import { outbox } from "../db/schema";
import { checkoutWithWallet, createMomoPaymentSession, processMomoIpn } from "../services/payment.service";
import { getMomoPartnerCode } from "../services/momo.service";
import { creditWallet } from "../services/wallet.service";
import { mockInventory } from "./helpers/fetchMock";

before(setupTestDb);
beforeEach(() => resetTables(...PAYMENT_TABLES));
after(teardownTestDb);

let inv: ReturnType<typeof mockInventory> | undefined;
afterEach(() => {
  inv?.restore();
  inv = undefined;
});

const shop = () =>
  mockInventory({
    inventories: {
      inv1: { price: 50000, name: "Cup", sellerId: "s1", quantity: 10 },
      inv2: { price: 10000, name: "Pen", sellerId: "s2", quantity: 10 },
    },
  });
const cart = { items: [{ productId: "inv1", quantity: 1 }, { productId: "inv2", quantity: 1 }] };
const placed = async () =>
  (await getDb().select().from(outbox)).filter((r) => (r.payload as any).type === "order.placed");

test("wallet checkout tells the sellers a new order arrived", async () => {
  inv = shop();
  await creditWallet("u1", 200000);
  const res: any = await checkoutWithWallet("u1", cart);

  const rows = await placed();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].topic, "order-events");
  assert.equal(rows[0].key, res.orderId);
  const p = rows[0].payload as any;
  assert.equal(p.orderId, res.orderId);
  assert.equal(p.buyerId, "u1");
  assert.deepEqual([...p.sellerIds].sort(), ["s1", "s2"]);
  assert.equal(p.amount, 60000);
  assert.ok(p.eventId && p.occurredAt);
});

test("momo IPN success writes one order.placed, a repeat IPN adds none", async () => {
  inv = shop();
  const order: any = await createMomoPaymentSession("u1", cart);
  assert.equal((await placed()).length, 0);
  const ipn = {
    orderId: order.orderId,
    partnerCode: getMomoPartnerCode(),
    amount: order.amount,
    resultCode: 0,
    message: "ok",
    transId: 1,
  };
  await processMomoIpn(ipn);
  await processMomoIpn(ipn);

  const rows = await placed();
  assert.equal(rows.length, 1);
  assert.deepEqual([...(rows[0].payload as any).sellerIds].sort(), ["s1", "s2"]);
});
