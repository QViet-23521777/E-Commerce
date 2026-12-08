import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { routePolyline, setOsrmFetch } from "../geo/osrm";
import { backfillLinkPolylines, startBackfillRetry } from "../geo/backfill";
import { setupTestDb, resetTables, teardownTestDb } from "./helpers/db";

const A = { lat: 10.7329, lng: 106.7217 };
const B = { lat: 10.8506, lng: 106.7719 };

const okBody = { code: "Ok", routes: [{ geometry: "abc~@?", distance: 20400, duration: 2710 }] };
const reply = (status: number, body: unknown) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

before(async () => {
  process.env.OSRM_URL = "http://osrm.test:5000";
  await setupTestDb();
});
afterEach(() => setOsrmFetch(async () => { throw new Error("offline"); }));
after(async () => {
  delete process.env.OSRM_URL;
  await teardownTestDb();
});

test("routePolyline returns the geometry, km and minutes from an Ok response", async () => {
  let called = "";
  setOsrmFetch((async (url: string) => { called = String(url); return new Response(JSON.stringify(okBody)); }) as unknown as typeof fetch);
  const r = await routePolyline(A, B);
  assert.deepEqual(r, { polyline: "abc~@?", distanceKm: 20, durationMin: 45 });
  assert.ok(called.startsWith("http://osrm.test:5000/route/v1/driving/106.7217,10.7329;106.7719,10.8506"));
  assert.ok(called.includes("overview=simplified") && called.includes("geometries=polyline"));
});

test("routePolyline returns null on 500, on code NoRoute, on timeout and when OSRM_URL is unset", async () => {
  setOsrmFetch(reply(500, {}));
  assert.equal(await routePolyline(A, B), null);
  setOsrmFetch(reply(200, { code: "NoRoute", routes: [] }));
  assert.equal(await routePolyline(A, B), null);
  setOsrmFetch((async () => { throw new DOMException("timed out", "TimeoutError"); }) as unknown as typeof fetch);
  assert.equal(await routePolyline(A, B), null);
  setOsrmFetch(reply(200, okBody));
  delete process.env.OSRM_URL;
  try {
    assert.equal(await routePolyline(A, B), null);
  } finally {
    process.env.OSRM_URL = "http://osrm.test:5000";
  }
});

test("backfillLinkPolylines stores a polyline on every road link and skips air links", async () => {
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  setOsrmFetch(reply(200, okBody));
  const roads = (await getDb().execute(sql`SELECT count(*)::int AS n FROM hub_links WHERE mode = 'road'`)).rows[0].n as number;
  assert.ok(roads > 0);
  assert.deepEqual(await backfillLinkPolylines(getDb()), { stored: roads, missing: 0 });
  const rows = (await getDb().execute(sql`SELECT mode, polyline FROM hub_links`)).rows as any[];
  for (const r of rows) {
    if (r.mode === "road") assert.equal(r.polyline, "abc~@?");
    else assert.equal(r.polyline, null);
  }
  assert.ok(rows.some((r) => r.mode === "air"));
  // second run has nothing left to do
  assert.deepEqual(await backfillLinkPolylines(getDb()), { stored: 0, missing: 0 });
});

test("backfillLinkPolylines leaves polyline null when OSRM fails and reports them missing", async () => {
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  setOsrmFetch(reply(500, {}));
  const roads = (await getDb().execute(sql`SELECT count(*)::int AS n FROM hub_links WHERE mode = 'road'`)).rows[0].n as number;
  assert.deepEqual(await backfillLinkPolylines(getDb()), { stored: 0, missing: roads });
  const n = (await getDb().execute(sql`SELECT count(*)::int AS n FROM hub_links WHERE polyline IS NOT NULL`)).rows[0].n;
  assert.equal(n, 0);
});

test("backfillLinkPolylines skips road links touching a foreign hub", async () => {
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  await getDb().execute(sql`UPDATE hubs SET country = 'CN' WHERE code = 'CUS-HAN'`);
  setOsrmFetch(reply(200, okBody));
  await backfillLinkPolylines(getDb());
  const rows = (await getDb().execute(sql`
    SELECT l.polyline FROM hub_links l
    JOIN hubs a ON a.id = l.from_hub_id JOIN hubs b ON b.id = l.to_hub_id
    WHERE l.mode = 'road' AND (a.code = 'CUS-HAN' OR b.code = 'CUS-HAN')`)).rows as any[];
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.polyline === null));
});

test("a second backfill run stores the polylines the first run could not (OSRM was still loading)", async () => {
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  const roads = (await getDb().execute(sql`SELECT count(*)::int AS n FROM hub_links WHERE mode = 'road'`)).rows[0].n as number;
  let calls = 0;
  setOsrmFetch((async () => {
    if (++calls <= roads) throw new Error("connection refused");
    return new Response(JSON.stringify(okBody));
  }) as unknown as typeof fetch);
  assert.deepEqual(await backfillLinkPolylines(getDb()), { stored: 0, missing: roads });
  assert.deepEqual(await backfillLinkPolylines(getDb()), { stored: roads, missing: 0 });
});

test("one failing row update is counted as missing and the rest are still stored", async () => {
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  setOsrmFetch(reply(200, okBody));
  const roads = (await getDb().execute(sql`SELECT count(*)::int AS n FROM hub_links WHERE mode = 'road'`)).rows[0].n as number;
  const [bad] = (await getDb().execute(sql`SELECT id FROM hub_links WHERE mode = 'road' ORDER BY id LIMIT 1`)).rows as any[];
  await getDb().execute(sql.raw(`
    CREATE OR REPLACE FUNCTION fail_one_link() RETURNS trigger AS $$
    BEGIN IF NEW.id = '${String(bad.id)}'::uuid THEN RAISE EXCEPTION 'boom'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;
    CREATE TRIGGER fail_one BEFORE UPDATE ON hub_links FOR EACH ROW EXECUTE FUNCTION fail_one_link();`));
  try {
    assert.deepEqual(await backfillLinkPolylines(getDb()), { stored: roads - 1, missing: 1 });
  } finally {
    await getDb().execute(sql`DROP TRIGGER fail_one ON hub_links`);
    await getDb().execute(sql`DROP FUNCTION fail_one_link()`);
  }
});

test("startBackfillRetry retries while rows are missing, stops when done, and can be cancelled", async () => {
  const results = [{ stored: 0, missing: 3 }, { stored: 3, missing: 0 }];
  let runs = 0;
  const stop = startBackfillRetry(async () => results[runs++] ?? { stored: 0, missing: 0 }, { delayMs: 5, maxTries: 20 });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(runs, 2);
  stop();

  let tries = 0;
  const stop2 = startBackfillRetry(async () => { tries++; throw new Error("db down"); }, { delayMs: 1, maxTries: 4 });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(tries, 4);
  stop2();

  let n = 0;
  const stop3 = startBackfillRetry(async () => { n++; return { stored: 0, missing: 1 }; }, { delayMs: 20, maxTries: 20 });
  await new Promise((r) => setTimeout(r, 5));
  stop3();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(n, 1);
});
