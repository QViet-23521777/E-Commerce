import { INVENTORY_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getDb } from "../db/client";
import { inventories, productReviews, products } from "../db/schema";
import { redisService } from "../services/redis.service";
import { seedShopProducts } from "../scripts/seedShopProducts";

before(setupTestDb);
beforeEach(() => resetTables(...INVENTORY_TABLES));
after(teardownTestDb);
after(() => redisService.disconnect());

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inv-seed-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const manifestPath = path.join(dir, "shops.json");
const datasetPath = path.join(dir, "products.json");
fs.writeFileSync(
  manifestPath,
  JSON.stringify([
    { sellerId: "01a20000-0000-7000-8000-000000000001", name: "A", address: "x", avatar: "y" },
    { sellerId: "01a20000-0000-7000-8000-000000000002", name: "B", address: "x", avatar: "y" },
  ]),
);
fs.writeFileSync(
  datasetPath,
  JSON.stringify(
    [1, 2, 3].map((i) => ({
      title: `Item ${i}`,
      description: "d",
      price: 10 + i,
      discountPercentage: 5.4,
      rating: 4.2,
      category: "smartphones",
      thumbnail: `https://x/${i}.png`,
      reviews: [{ rating: 4.6, comment: "ok", date: "2025-01-01T00:00:00Z", reviewerName: "r" }],
    })),
  ),
);

const counts = async () => ({
  products: (await getDb().select().from(products)).length,
  inventories: (await getDb().select().from(inventories)).length,
  reviews: (await getDb().select().from(productReviews)).length,
});

test("seedShopProducts seeds every shop and is repeatable in one process", async () => {
  const first = await seedShopProducts({ manifestPath, datasetPath });
  const c1 = await counts();
  assert.ok(c1.products >= 36 && c1.products <= 44, String(c1.products));
  assert.equal(c1.inventories, c1.products);
  assert.equal(c1.reviews, c1.products);
  assert.deepEqual(first, { products: c1.products, inventories: c1.inventories });
  const rows = await getDb().select().from(products);
  assert.ok(rows.every((p) => p.status === "approved" && p.type === "Electronics" && Number.isInteger(p.price)));
  const [review] = await getDb().select().from(productReviews);
  assert.equal(review.rating, 5);

  const second = await seedShopProducts({ manifestPath, datasetPath });
  assert.deepEqual(await counts(), c1);
  assert.deepEqual(second, first);
});
