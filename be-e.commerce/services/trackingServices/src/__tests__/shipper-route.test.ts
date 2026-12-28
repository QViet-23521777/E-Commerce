import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { setOsrmFetch } from "../geo/osrm";
import trackingRoutes from "../routes/tracking.routes";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { makeDriver } from "./helpers/dispatch";

const app = new Hono().route("/api/tracking", trackingRoutes);
const MINE = "11111111-1111-4111-8111-111111111111";
const THEIRS = "22222222-2222-4222-8222-222222222222";
const DONE = "33333333-3333-4333-8333-333333333333";
const ME = { lat: 10.75, lng: 106.7 };
let asked: string[] = [];

const ask = async (user: string, body: unknown) => {
  const res = await app.request("/api/tracking/shipper/route", {
    method: "POST",
    headers: { "x-user-id": user, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: ((await res.json()) as any).data };
};

before(async () => {
  process.env.OSRM_URL = "http://osrm.test:5000";
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
});
after(async () => {
  delete process.env.OSRM_URL;
  await teardownTestDb();
});
beforeEach(async () => {
  asked = [];
  setOsrmFetch((async (url: string) => {
    asked.push(String(url));
    return new Response(JSON.stringify({ code: "Ok", routes: [{ geometry: "abc", distance: 3240.4, duration: 541.6 }] }));
  }) as unknown as typeof fetch);
  await resetTables("shipments", "shippers");
  await makeDriver("me", "HCM-Q7");
  await getDb().execute(sql`INSERT INTO shipments (order_id, status, shipper_id, dest_lat, dest_lng) VALUES
    (${MINE}, 'out_for_delivery', 'me', 10.8, 106.65),
    (${THEIRS}, 'out_for_delivery', 'other', 10.9, 106.9),
    (${DONE}, 'delivered', 'me', 10.8, 106.65)`);
});

test("the road to a parcel being delivered starts at the shipper and ends at the buyer's pin", async () => {
  const r = await ask("me", { ...ME, orderId: MINE });
  assert.deepEqual([r.status, r.data], [200, { polyline: "abc", distanceM: 3240, durationS: 542 }]);
  assert.ok(asked[0].includes("/driving/106.7,10.75;106.65,10.8?overview=full"));
});

test("without an order the road goes to the shipper's own hub", async () => {
  assert.equal((await ask("me", ME)).status, 200);
  const [hub] = (await getDb().execute(sql`SELECT lat, lng FROM hubs WHERE code = 'HCM-Q7'`)).rows as any[];
  assert.ok(asked[0].includes(`/driving/106.7,10.75;${hub.lng},${hub.lat}?`));
});

test("someone else's parcel, a finished one, a non-shipper and bad input are refused without routing", async () => {
  assert.equal((await ask("me", { ...ME, orderId: THEIRS })).status, 403);
  assert.equal((await ask("me", { ...ME, orderId: DONE })).status, 409);
  assert.equal((await ask("me", { ...ME, orderId: "44444444-4444-4444-8444-444444444444" })).status, 404);
  assert.equal((await ask("nobody", ME)).status, 403);
  assert.equal((await ask("me", { lat: 100, lng: 0 })).status, 400);
  assert.equal((await ask("me", { ...ME, orderId: 5 })).status, 400);
  assert.deepEqual(asked, []);
});

test("a routing outage answers 200 with null", async () => {
  setOsrmFetch((async () => new Response("{}", { status: 500 })) as unknown as typeof fetch);
  assert.deepEqual(await ask("me", { ...ME, orderId: MINE }), { status: 200, data: null });
});

test("an order the buyer never pinned has no destination point and no road, not the hub's", async () => {
  await getDb().execute(sql`UPDATE shipments s SET dest_lat = h.lat, dest_lng = h.lng FROM hubs h
    WHERE h.code = 'HCM-Q7' AND s.order_id = ${MINE}`);
  assert.deepEqual(await ask("me", { ...ME, orderId: MINE }), { status: 200, data: null });
  assert.deepEqual(asked, []);
  const res = await app.request("/api/tracking/shipper/me", { headers: { "x-user-id": "me" } });
  const { jobs } = ((await res.json()) as any).data;
  assert.deepEqual(jobs.map((j: any) => [j.orderId, j.dest]), [[MINE, null]]);
});
