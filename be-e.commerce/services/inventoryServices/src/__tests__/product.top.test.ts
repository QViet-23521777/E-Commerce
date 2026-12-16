import { INVENTORY_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { redisService } from "../services/redis.service";
import {
  getTopByListType,
  getTopByType,
  getTopPoint,
  getTopProductPurchases,
  getTopSale,
} from "../services/product.services";
import { makeInventory, makeProduct } from "./helpers/fixtures";

before(setupTestDb);
beforeEach(() => resetTables(...INVENTORY_TABLES));
after(teardownTestDb);
after(() => redisService.disconnect());

/** An approved product a shop carries. */
const owned = async (over: Parameters<typeof makeProduct>[0] = {}) => {
  const p = await makeProduct(over);
  await makeInventory(p.id);
  return p;
};

test("only approved products a shop carries are listed", async () => {
  const good = await owned({ type: "Electronics" });
  await makeProduct({ status: "pending", type: "Electronics" }).then((p) => makeInventory(p.id));
  await makeProduct({ type: "Electronics" }); // no inventory

  for (const res of [
    await getTopProductPurchases(10),
    await getTopSale(10, 0, ""),
    await getTopPoint(10, 0, ""),
    await getTopByType(10, "", "Electronics"),
  ]) {
    assert.deepEqual((res.items as any[]).map((i) => i._id), [good.id]);
  }
});

test("top purchases sorts desc with id tie-break and pages without gaps", async () => {
  for (const n of [5, 5, 5, 3, 3, 1, 0]) await owned({ numPurchases: n });

  const seen: any[] = [];
  let cursor: any = undefined;
  for (let page = 0; page < 5; page++) {
    const res: any = await getTopProductPurchases(3, cursor?.lastnumPurchases, cursor?.lastId);
    seen.push(...res.items);
    cursor = res.nextCusor;
    if (res.items.length < 3) break;
  }
  assert.equal(seen.length, 7);
  assert.equal(new Set(seen.map((i) => i._id)).size, 7);
  for (let i = 1; i < seen.length; i++) {
    const a = seen[i - 1];
    const b = seen[i];
    assert.ok(a.numPurchases > b.numPurchases || (a.numPurchases === b.numPurchases && a._id < b._id));
  }

  const garbage: any = await getTopProductPurchases(3, 5, "garbage");
  assert.deepEqual(garbage.items.map((i: any) => i._id), seen.slice(0, 3).map((i) => i._id));
});

test("top sale and top point", async () => {
  for (const sale of [30, 10, 20]) await owned({ sale, point: sale / 10 });
  const sale: any = await getTopSale(2, 0, "");
  assert.deepEqual(sale.items.map((i: any) => i.sale), [30, 20]);
  const nextSale: any = await getTopSale(2, sale.nextCusor.lastSale, sale.nextCusor.lastId);
  assert.deepEqual(nextSale.items.map((i: any) => i.sale), [10]);

  const point: any = await getTopPoint(2, 0, "");
  assert.deepEqual(point.items.map((i: any) => i.point), [3, 2]);
  const nextPoint: any = await getTopPoint(2, point.nextCusor.lastPoint, point.nextCusor.lastId);
  assert.deepEqual(nextPoint.items.map((i: any) => i.point), [1]);
});

test("odd cursors are ignored, not 500", async () => {
  const p = await owned({ numPurchases: 4, point: 4 });
  const a: any = await getTopProductPurchases(3, 3.5, p.id);
  assert.equal(a.items.length, 1);
  const b: any = await getTopPoint(3, NaN, p.id);
  assert.equal(b.items.length, 1);
  const c: any = await getTopProductPurchases(-5);
  assert.equal(c.items.length, 1);
});

test("top by type puts best sellers first and pages without gaps", async () => {
  // Real signature: getTopByType(limit, lastId, type).
  const made: { id: string; sold: number }[] = [];
  for (const sold of [1, 7, 7, 0, 9]) made.push({ id: (await owned({ type: "Electronics", numPurchases: sold })).id, sold });
  await owned({ type: "Decor", numPurchases: 50 });

  const seen: string[] = [];
  let lastId = "";
  for (let page = 0; page < 4; page++) {
    const res: any = await getTopByType(2, lastId, "Electronics");
    seen.push(...res.items.map((i: any) => i._id));
    if (!res.nextCusor) break;
    lastId = res.nextCusor.lastId;
  }
  const expected = [...made].sort((a, b) => b.sold - a.sold || (a.id < b.id ? -1 : 1)).map((m) => m.id);
  assert.deepEqual(seen, expected);
});

test("list-type keeps the legacy loop", async () => {
  await owned({ type: "Fashion" });
  await owned({ type: "Decor" });
  const res: any = await getTopByListType(2, ["Fashion"]);
  assert.equal(res.listItems.length, 2);
  assert.ok(res.listItems.every((i: any) => typeof i.track === "number"));
  assert.deepEqual(Object.keys(res.nextCursor), [
    "lastPriceId", "lastSaleId", "lastnumPurchasesId", "lastPointId",
    "lastPrice", "lastSale", "lastnumPurchases", "lastPoint",
  ]);
});
