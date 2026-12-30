import { PAYMENT_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { getDb } from "../db/client";
import { paymentItems, payments } from "../db/schema";
import internalRoutes from "../routes/internal.routes";

const secret = process.env.INTERNAL_SECRET;
before(async () => {
  process.env.INTERNAL_SECRET = "goods-test";
  await setupTestDb();
});
beforeEach(() => resetTables(...PAYMENT_TABLES));
after(async () => {
  if (secret === undefined) delete process.env.INTERNAL_SECRET;
  else process.env.INTERNAL_SECRET = secret;
  await teardownTestDb();
});

const order = async (orderId: string, names: string[]) => {
  const [p] = await getDb().insert(payments).values({ userId: "u1", provider: "wallet", orderId, amount: 100, orderInfo: "x" }).returning();
  if (names.length === 0) return;
  await getDb().insert(paymentItems).values(
    names.map((name, position) => ({ paymentId: p.id, position, productId: "i", name, image: `${name}.jpg`, quantity: position + 1, unitPrice: 100, totalPrice: 100 })),
  );
};
const ask = (ids: string, key = "goods-test") => internalRoutes.request(`/orders/goods?ids=${ids}`, { headers: { "x-internal-secret": key } });

test("goods come per order, in order, without prices or the buyer", async () => {
  await order("o1", ["Áo", "Quần"]);
  await order("o2", ["Ghế"]);
  await order("o3", []);
  const res = await ask("o1,o3,none");
  assert.equal(res.status, 200);
  assert.deepEqual(((await res.json()) as any).data, {
    o1: [{ name: "Áo", image: "Áo.jpg", quantity: 1 }, { name: "Quần", image: "Quần.jpg", quantity: 2 }],
  });
  assert.deepEqual(((await (await ask("")).json()) as any).data, {});
});

test("only other services may ask", async () => {
  assert.equal((await ask("o1", "wrong")).status, 403);
});
