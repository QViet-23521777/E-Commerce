// One-off repair: "buy" events recorded before 2026-12-15 hold the listing id
// (inventories.id) where the catalogue product id (products.id) belongs.
//   ACTIVITY_DATABASE_URL=... INVENTORY_DATABASE_URL=... node backfill-buy-product-ids.mjs [--apply]
// Without --apply it only prints what it would change. Safe to run again.
import { createRequire } from "node:module";

const { Client } = createRequire(new URL("../services/activityServices/package.json", import.meta.url))("pg");
const { ACTIVITY_DATABASE_URL, INVENTORY_DATABASE_URL } = process.env;
if (!ACTIVITY_DATABASE_URL || !INVENTORY_DATABASE_URL) {
  console.error("Set ACTIVITY_DATABASE_URL and INVENTORY_DATABASE_URL");
  process.exit(1);
}
const apply = process.argv.includes("--apply");
const activity = new Client({ connectionString: ACTIVITY_DATABASE_URL });
const inventory = new Client({ connectionString: INVENTORY_DATABASE_URL });

try {
  await activity.connect();
  await inventory.connect();
  const { rows: bought } = await activity.query(
    "select product_id as id, count(*)::int as n from user_activities where activity = 'buy' and product_id is not null group by 1 order by 1",
  );
  const ids = bought.map((b) => b.id);
  // Compared as text: an old event may hold something that is not a uuid.
  const listings = new Map((await inventory.query("select id::text as id, product_id::text as product from inventories where id::text = any($1)", [ids])).rows.map((r) => [r.id, r.product]));
  const products = new Set((await inventory.query("select id::text as id from products where id::text = any($1)", [ids])).rows.map((r) => r.id));

  const wrong = bought.filter((b) => listings.has(b.id));
  for (const b of wrong) console.log(`${b.id} -> ${listings.get(b.id)} (${b.n} dòng)`);
  for (const b of bought) if (!listings.has(b.id) && !products.has(b.id)) console.log(`không khớp, giữ nguyên: ${b.id} (${b.n} dòng)`);

  let changed = 0;
  if (apply) {
    await activity.query("begin");
    for (const b of wrong) {
      const r = await activity.query("update user_activities set product_id = $1 where activity = 'buy' and product_id = $2", [listings.get(b.id), b.id]);
      changed += r.rowCount;
    }
    await activity.query("commit");
  }
  const planned = wrong.reduce((s, b) => s + b.n, 0);
  console.log(apply ? `Đã đổi ${changed} dòng` : `Chạy thử: sẽ đổi ${planned} dòng. Thêm --apply để ghi.`);
} finally {
  // Closing without commit rolls an unfinished transaction back.
  await activity.end();
  await inventory.end();
}
