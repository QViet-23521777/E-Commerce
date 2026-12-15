import { INVENTORY_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { inventories, products } from "../db/schema";
import { redisService } from "../services/redis.service";
import {
  buyProduct,
  buyProductByList,
  checkInventory,
  createInventory,
  findInventoriesByName,
  findInventoryById,
  getInventoryBySellerId,
  getShopByProductId,
  restoreInventory,
  restoreInventoryByList,
  updateInventoryQuantity,
} from "../services/inventory.services";
import { makeInventory, makeProduct } from "./helpers/fixtures";

before(setupTestDb);
beforeEach(() => resetTables(...INVENTORY_TABLES));
after(teardownTestDb);
after(() => redisService.disconnect());

const qty = async (id: string) =>
  (await getDb().select({ q: inventories.quantity }).from(inventories).where(eq(inventories.id, id)))[0].q;

test("buyProduct is atomic under contention", async () => {
  const p = await makeProduct();
  const inv = await makeInventory(p.id, "s1", 1);
  const results = await Promise.allSettled([buyProduct(inv.id, 1), buyProduct(inv.id, 1)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(await qty(inv.id), 0);
});

test("buyProductByList rolls back the whole batch", async () => {
  const a = await makeInventory((await makeProduct()).id, "s1", 5);
  const b = await makeInventory((await makeProduct()).id, "s1", 5);
  const c = await makeInventory((await makeProduct()).id, "s1", 0);
  await assert.rejects(
    buyProductByList([
      { inventoryId: a.id, quantity: 1 },
      { inventoryId: b.id, quantity: 1 },
      { inventoryId: c.id, quantity: 1 },
    ]),
    { message: `Insufficient inventory or not found for ${c.id}` },
  );
  assert.equal(await qty(a.id), 5);
  assert.equal(await qty(b.id), 5);

  const ok: any[] = await buyProductByList([{ inventoryId: a.id, quantity: 2 }]);
  assert.equal(ok[0].quantity, 3);
  assert.deepEqual(Object.keys(ok[0]), ["_id", "name", "sellerId", "productId", "quantity", "createdAt", "updatedAt"]);
});

test("bad quantities are rejected", async () => {
  const inv = await makeInventory((await makeProduct()).id, "s1", 5);
  for (const q of [-1, 0, 1.5, "x"]) {
    const items = [{ inventoryId: inv.id, quantity: q as any }];
    await assert.rejects(buyProduct(inv.id, q as any), { message: "Invalid quantity" });
    await assert.rejects(buyProductByList(items), { message: "Invalid quantity" });
    await assert.rejects(restoreInventory(inv.id, q as any), { message: "Invalid quantity" });
    await assert.rejects(restoreInventoryByList(items), { message: "Invalid quantity" });
    await assert.rejects(checkInventory(items), { message: "Invalid quantity" });
  }
  await assert.rejects(updateInventoryQuantity(inv.id, -1), { message: "Invalid quantity" });
  await assert.rejects(updateInventoryQuantity(inv.id, 1.5), { message: "Invalid quantity" });
  assert.equal(await qty(inv.id), 5);
  const zero: any = await updateInventoryQuantity(inv.id, 0);
  assert.equal(zero.quantity, 0);
});

test("restoreInventoryByList is atomic", async () => {
  const inv = await makeInventory((await makeProduct()).id, "s1", 5);
  await assert.rejects(
    restoreInventoryByList([
      { inventoryId: inv.id, quantity: 2 },
      { inventoryId: randomUUID(), quantity: 1 },
    ]),
    (e: Error) => e.message.startsWith("Inventory not found"),
  );
  assert.equal(await qty(inv.id), 5);
  const back: any = await restoreInventory(inv.id, 3);
  assert.equal(back.quantity, 8);
  await assert.rejects(restoreInventory("junk", 1), { message: "Inventory not found" });
});

test("createInventory enforces one listing per seller and product", async () => {
  const p = await makeProduct();
  const created: any = await createInventory("s1", "Điện Thoại", p.id, 3);
  assert.deepEqual(Object.keys(created), ["name", "sellerId", "productId", "quantity", "_id", "createdAt", "updatedAt"]);
  assert.equal(created.name, "đien thoai");
  await assert.rejects(createInventory("s1", "again", p.id, 1), { message: "Inventory already exists for this product" });
  await assert.rejects(createInventory("s1", "x", randomUUID(), 1), { message: "Product does not exists" });
  await assert.rejects(createInventory("s1", "x", "junk", 1), { message: "Product does not exists" });
});

test("views keep the Mongo shape", async () => {
  const p = await makeProduct({ imageUrl: "https://x/p.png" });
  const inv = await makeInventory(p.id, "s1", 4);

  const one: any = await findInventoryById(inv.id);
  assert.deepEqual(Object.keys(one.productId), ["_id", "name", "price", "sale", "imageUrl"]);
  assert.equal(one.productId._id, p.id);
  assert.deepEqual(Object.keys(one), ["_id", "name", "sellerId", "productId", "quantity", "createdAt", "updatedAt"]);

  const mine: any[] = await getInventoryBySellerId("s1");
  assert.equal(mine[0].productId._id, p.id);
  assert.ok(Array.isArray(mine[0].productId.reviews));
  assert.deepEqual(await getInventoryBySellerId("nobody"), []);

  await assert.rejects(findInventoryById(randomUUID()), { message: "Inventory not found" });
  await assert.rejects(findInventoryById("65f0a1b2c3d4e5f6a7b8c9d0"), { message: "Inventory not found" });
});

test("findInventoriesByName matches literally", async () => {
  const p1 = await makeProduct();
  const p2 = await makeProduct();
  await getDb().insert(inventories).values([
    { productId: p1.id, sellerId: "s1", name: "sale 50% off", quantity: 1 },
    { productId: p2.id, sellerId: "s1", name: "plain", quantity: 1 },
  ]);
  const hit: any[] = await findInventoriesByName("50%");
  assert.deepEqual(hit.map((i) => i.name), ["sale 50% off"]);
  await assert.rejects(findInventoriesByName("nothing"), { message: "Inventory not found" });
});

test("getShopByProductId", async () => {
  const a = await makeProduct({ numPurchases: 7 });
  const b = await makeProduct({ numPurchases: 5 });
  const inv = await makeInventory(a.id, "s1");
  await makeInventory(b.id, "s1");
  assert.deepEqual(await getShopByProductId(a.id), {
    sellerId: "s1",
    inventoryId: inv.id,
    productCount: 2,
    unitsSold: 12,
  });
  await assert.rejects(getShopByProductId("junk"), { message: "SHOP_NOT_FOUND" });
});

test("checkInventory", async () => {
  const inv = await makeInventory((await makeProduct()).id, "s1", 1);
  assert.equal(await checkInventory([{ inventoryId: inv.id, quantity: 1 }]), true);
  await assert.rejects(checkInventory([{ inventoryId: inv.id, quantity: 2 }]), {
    message: `Insufficient inventory for ${inv.name}`,
  });
  const missing = randomUUID();
  await assert.rejects(checkInventory([{ inventoryId: missing, quantity: 1 }]), {
    message: `Inventory not found for ${missing}`,
  });
});

test("findInventoryById exposes the product sale so payment can charge the sale price", async () => {
  const onSale = await makeProduct({ price: 1286074, sale: 20 });
  const inv = await makeInventory(onSale.id, "s1", 5);
  const view: any = await findInventoryById(inv.id);
  assert.equal(view.productId.price, 1286074);
  assert.equal(view.productId.sale, 20);

  const plain = await makeProduct({ price: 500 });
  const inv2 = await makeInventory(plain.id, "s1", 5);
  assert.equal(((await findInventoryById(inv2.id)) as any).productId.sale, 0);
});

const sold = async (id: string) =>
  (await getDb().select({ n: products.numPurchases }).from(products).where(eq(products.id, id)))[0].n;

test("buying counts units sold, across shops and for a single listing", async () => {
  const p = await makeProduct({ numPurchases: 0 });
  const a = await makeInventory(p.id, "s1", 10);
  const b = await makeInventory(p.id, "s2", 10);
  await buyProductByList([
    { inventoryId: a.id, quantity: 2 },
    { inventoryId: b.id, quantity: 3 },
  ]);
  assert.equal(await sold(p.id), 5);
  await buyProduct(a.id, 1);
  assert.equal(await sold(p.id), 6);
});

test("a batch that fails counts nothing", async () => {
  const p = await makeProduct({ numPurchases: 4 });
  const q = await makeProduct({ numPurchases: 4 });
  const a = await makeInventory(p.id, "s1", 10);
  const b = await makeInventory(q.id, "s1", 0);
  await assert.rejects(
    buyProductByList([
      { inventoryId: a.id, quantity: 2 },
      { inventoryId: b.id, quantity: 1 },
    ]),
  );
  await assert.rejects(buyProduct(b.id, 1));
  assert.equal(await qty(a.id), 10);
  assert.equal(await sold(p.id), 4);
  assert.equal(await sold(q.id), 4);
});

test("restoring stock takes the units back, never below zero", async () => {
  const p = await makeProduct({ numPurchases: 5 });
  const a = await makeInventory(p.id, "s1", 10);
  await restoreInventoryByList([{ inventoryId: a.id, quantity: 2 }]);
  assert.equal(await sold(p.id), 3);
  await restoreInventory(a.id, 1);
  assert.equal(await sold(p.id), 2);
  await restoreInventory(a.id, 9);
  assert.equal(await sold(p.id), 0);
});

test("a counter at the integer limit does not block a purchase", async () => {
  const p = await makeProduct({ numPurchases: 2147483646 });
  const a = await makeInventory(p.id, "s1", 10);
  await buyProduct(a.id, 5);
  assert.equal(await sold(p.id), 2147483647);
  assert.equal(await qty(a.id), 5);
});

test("orders for the same products through different listings do not deadlock", async () => {
  const p1 = await makeProduct({ numPurchases: 0 });
  const p2 = await makeProduct({ numPurchases: 0 });
  // Listing ids are time-ordered, so shop B's listings lock in the opposite product order.
  const a1 = await makeInventory(p1.id, "A", 1000);
  const a2 = await makeInventory(p2.id, "A", 1000);
  const b2 = await makeInventory(p2.id, "B", 1000);
  const b1 = await makeInventory(p1.id, "B", 1000);
  const order = (...ids: string[]) => buyProductByList(ids.map((inventoryId) => ({ inventoryId, quantity: 1 })));
  for (let i = 0; i < 20; i++) await Promise.all([order(a1.id, a2.id), order(b2.id, b1.id)]);
  assert.equal(await sold(p1.id), 40);
  assert.equal(await sold(p2.id), 40);
});
