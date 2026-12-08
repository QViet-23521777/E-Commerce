import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { setupTestDb, resetTables, teardownTestDb } from "./helpers/db";

before(async () => {
  await setupTestDb();
});
after(teardownTestDb);

const count = async (table: string) => {
  const r = await getDb().execute(sql.raw(`SELECT count(*)::int AS n FROM ${table}`));
  return r.rows[0].n as number;
};

test("seed creates 22 hubs and 44 links and both directions of every link", async () => {
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  assert.equal(await count("hubs"), 22);

  const links = (await getDb().execute(sql`
    SELECT l.mode, l.duration_min, r.duration_min AS rev_duration, r.id AS rev_id
    FROM hub_links l
    LEFT JOIN hub_links r ON r.from_hub_id = l.to_hub_id AND r.to_hub_id = l.from_hub_id
  `)).rows as any[];
  assert.equal(links.length, 44);
  for (const l of links) {
    assert.ok(l.rev_id, "reverse link exists");
    assert.equal(l.rev_duration, l.duration_min);
  }

  const air = (await getDb().execute(sql`
    SELECT l.mode FROM hub_links l
    JOIN hubs a ON a.id = l.from_hub_id JOIN hubs b ON b.id = l.to_hub_id
    WHERE (a.code = 'HCM-SORT' AND b.code = 'HN-SORT') OR (a.code = 'HN-SORT' AND b.code = 'HCM-SORT')
  `)).rows as any[];
  assert.equal(air.length, 2);
  assert.ok(air.every((r) => r.mode === "air"));
});

test("seedHubs is idempotent", async () => {
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  const links = await count("hub_links");
  await seedHubs(getDb());
  assert.equal(await count("hubs"), 22);
  assert.equal(await count("hub_links"), links);
});

test("listHubs returns each hub's country", async () => {
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  const { listHubs } = await import("../services/shipments");
  const all = await listHubs();
  assert.equal(all.find((h) => h.code === "CN-GZ")?.country, "CN");
  assert.equal(all.find((h) => h.code === "HCM-SORT")?.country, "VN");
});
