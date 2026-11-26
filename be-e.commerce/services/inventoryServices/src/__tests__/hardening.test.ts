import { INVENTORY_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

// Regressions found by the phase 7 final review: inputs that still reached
// Postgres as a deadlock, an out-of-range number or a NUL byte (→ 500).
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { inventories } from "../db/schema";
import { redisService } from "../services/redis.service";
import {
  buyProductByList,
  createInventory,
  getInventoryBySellerId,
  restoreInventory,
  restoreInventoryByList,
} from "../services/inventory.services";
import {
  createProduct,
  getTopByType,
  getTopPoint,
  getTopProductPurchases,
  listSellerReviews,
  replyToReview,
  searchProductsAdvanced,
  setProductStatus,
} from "../services/product.services";
import { makeInventory, makeProduct, makeReview } from "./helpers/fixtures";

before(setupTestDb);
beforeEach(() => resetTables(...INVENTORY_TABLES));
after(teardownTestDb);
after(() => redisService.disconnect());

const qty = async (id: string) =>
  (await getDb().select({ q: inventories.quantity }).from(inventories).where(eq(inventories.id, id)))[0].q;

test("opposite-order batches never deadlock", async () => {
  const a = await makeInventory((await makeProduct()).id, "s1", 1000);
  const b = await makeInventory((await makeProduct()).id, "s1", 1000);
  const runs = [];
  for (let i = 0; i < 10; i++) {
    runs.push(
      buyProductByList([{ inventoryId: a.id, quantity: 1 }, { inventoryId: b.id, quantity: 1 }]),
      buyProductByList([{ inventoryId: b.id, quantity: 1 }, { inventoryId: a.id, quantity: 1 }]),
    );
  }
  const results = await Promise.allSettled(runs);
  const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
  assert.equal(failed.length, 0, failed[0]?.reason?.message);
  assert.equal(await qty(a.id), 980);
  assert.equal(await qty(b.id), 980);

  const back = await Promise.allSettled([
    restoreInventoryByList([{ inventoryId: a.id, quantity: 1 }, { inventoryId: b.id, quantity: 1 }]),
    restoreInventoryByList([{ inventoryId: b.id, quantity: 1 }, { inventoryId: a.id, quantity: 1 }]),
  ]);
  assert.ok(back.every((r) => r.status === "fulfilled"));
});

test("a repeated listing in one batch is taken once with the summed quantity", async () => {
  const a = await makeInventory((await makeProduct()).id, "s1", 3);
  await assert.rejects(
    buyProductByList([{ inventoryId: a.id, quantity: 2 }, { inventoryId: a.id, quantity: 2 }]),
    { message: `Insufficient inventory or not found for ${a.id}` },
  );
  assert.equal(await qty(a.id), 3);
  await buyProductByList([{ inventoryId: a.id, quantity: 1 }, { inventoryId: a.id, quantity: 2 }]);
  assert.equal(await qty(a.id), 0);
});

test("out-of-range numbers are clamped or ignored, not 500", async () => {
  const p = await makeProduct({ price: 300 });
  await makeInventory(p.id);
  assert.equal((await searchProductsAdvanced({ minPrice: 1.5 })).total, 1);
  assert.equal((await searchProductsAdvanced({ maxPrice: 1e20 })).total, 1);
  assert.equal((await searchProductsAdvanced({ minPrice: -1e20, maxPrice: 299.9 })).total, 0);
  assert.equal(((await getTopProductPurchases(5, 1e20, p.id)) as any).items.length, 1);
  assert.equal(((await getTopPoint(5, 1e12, p.id)) as any).items.length, 1);

  const big: any = await createProduct("Big", "d", 1e20, { imageUrl: "https://x/a.png" }, "Decor", 1e12);
  assert.equal(big.price, Number.MAX_SAFE_INTEGER);
  assert.equal(big.point, 2147483647);
});

test("NUL bytes in lookups match nothing instead of failing", async () => {
  const p = await makeProduct({ type: "Decor" });
  await makeInventory(p.id, "s1");
  assert.deepEqual(((await getTopByType(5, "", "De\u0000cor")) as any).items, []);
  assert.equal((await searchProductsAdvanced({ type: "a\u0000" })).total, 0);
  assert.deepEqual(await getInventoryBySellerId("s\u00001"), []);
  assert.deepEqual(await listSellerReviews("s\u00001"), []);
});

test("NUL bytes in stored text are stripped or rejected", async () => {
  const p = await makeProduct({ status: "pending" });
  await makeInventory(p.id, "s1");
  const r = await makeReview(p.id);

  const reply: any = await replyToReview(p.id, r.id, "tha\u0000nks", "s1");
  assert.equal(reply.reply.body, "thanks");
  const rejected: any = await setProductStatus(p.id, "rejected", "blu\u0000rry");
  assert.equal(rejected.rejectionReason, "blurry");

  const other = await makeProduct();
  const created: any = await createInventory("s1", "na\u0000me", other.id, 1);
  assert.equal(created.name, "name");
  await assert.rejects(createInventory("s\u00001", "x", other.id, 1), { message: "Missing required fields" });
});

test("createInventory requires a seller id", async () => {
  const p = await makeProduct();
  for (const sellerId of [undefined, null, "", "  "]) {
    await assert.rejects(createInventory(sellerId as any, "x", p.id, 1), { message: "Missing required fields" });
  }
  assert.equal((await getDb().select().from(inventories)).length, 0);
});

test("a restore that would overflow quantity is rejected", async () => {
  const a = await makeInventory((await makeProduct()).id, "s1", 2147483600);
  await assert.rejects(restoreInventoryByList([{ inventoryId: a.id, quantity: 100 }]), { message: "Invalid quantity" });
  assert.equal(await qty(a.id), 2147483600);
  await assert.rejects(restoreInventory(a.id, 100), { message: "Invalid quantity" });
  assert.equal(await qty(a.id), 2147483600);
  // A missing listing still answers "not found".
  await assert.rejects(restoreInventory("01a21739-0000-7000-8000-000000000000", 1), { message: "Inventory not found" });
});
