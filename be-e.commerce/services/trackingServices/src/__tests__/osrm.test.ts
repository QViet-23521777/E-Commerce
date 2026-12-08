import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { routePolyline, setOsrmFetch } from "../geo/osrm";
import { backfillLinkPolylines } from "../geo/backfill";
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
  assert.equal(await backfillLinkPolylines(getDb()), roads);
  const rows = (await getDb().execute(sql`SELECT mode, polyline FROM hub_links`)).rows as any[];
  for (const r of rows) {
    if (r.mode === "road") assert.equal(r.polyline, "abc~@?");
    else assert.equal(r.polyline, null);
  }
  assert.ok(rows.some((r) => r.mode === "air"));
  // second run has nothing left to do
  assert.equal(await backfillLinkPolylines(getDb()), 0);
});

test("backfillLinkPolylines leaves polyline null when OSRM fails and returns 0", async () => {
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  setOsrmFetch(reply(500, {}));
  assert.equal(await backfillLinkPolylines(getDb()), 0);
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
