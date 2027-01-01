import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { createDispatch, declineOffer } from "../dispatch/engine";
import { giveTo, load, makeDriver, makeParcel, moveTo, openOffer, rows } from "./helpers/dispatch";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { setSellerAddressLookup } from "../lookup/seller";
import { setUserProfileLookup } from "../lookup/users";
import { lackOf } from "../dispatch/staffing";
import { assignHubStaff, setNow } from "../services/shipments";
import trackingRoutes, { internalRoutes } from "../routes/tracking.routes";

const app = new Hono().route("/api/tracking", trackingRoutes).route("/internal", internalRoutes);
const SECRET = "agent-secret-for-tests";
const Q7 = "Quận 7, TP. Hồ Chí Minh";
const HOUR = 3_600_000;
const hub: Record<string, string> = {};

const agent = async (method: string, body?: unknown, p = "/forecast", secret = SECRET) => {
  const res = await app.request(`/internal/agent${p}`, {
    method,
    headers: { "content-type": "application/json", "x-agent-secret": secret },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: ((await res.json()) as any).data };
};
const as = async (user: string, p: string, role = "") => {
  const res = await app.request(`/api/tracking${p}`, { headers: { "x-user-id": user, "x-user-role": role } });
  return { status: res.status, data: ((await res.json()) as any).data };
};
const at = async (code: string) => ((await agent("GET")).data.hubs as any[]).find((h) => h.hubCode === code);
const need = async (code: string) => {
  const h = await at(code);
  return [h.toBuyer, h.onward, h.pickup];
};
const tell = (expected?: number, hubId = hub["HCM-Q7"]) => agent("POST", { hubId, expected });
const notes = async () => ((await as("staff", "/hub/agent-notes")).data as any[]).filter((n) => n.kind === "forecast");
const later = (ms: number) => {
  const t = new Date(Date.now() + ms);
  setNow(() => t);
};

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  for (const h of await rows("SELECT id, code FROM hubs")) hub[h.code] = h.id;
});
after(async () => {
  setSellerAddressLookup(null);
  setUserProfileLookup(null);
  delete process.env.AGENT_SECRET;
  await teardownTestDb();
});
beforeEach(async () => {
  process.env.AGENT_SECRET = SECRET;
  setGpsStore(new MemoryGpsStore());
  setUserProfileLookup(async (id) => ({ name: id, email: `${id}@test.local` }));
  await resetTables("shipments", "hub_staff", "shippers", "outbox", "dispatch_log", "dispatches", "agent_notes");
  await assignHubStaff("staff", "HCM-Q7");
});
afterEach(() => setNow(null));

test("trucks cannot stand in for shippers at the buyers' doors", () => {
  const n = { toBuyer: 3, onward: 0, pickup: 0, shipperRoom: 2, truckRoom: 100 };
  assert.equal(lackOf(n), "shipper");
  assert.equal(lackOf({ ...n, shipperRoom: 3, truckRoom: 0 }), null);
  assert.equal(lackOf({ ...n, shipperRoom: 3, truckRoom: 0, onward: 1 }), "driver");
  assert.equal(lackOf({ ...n, shipperRoom: 3, truckRoom: 0 }, 1), "driver");
});

test("counts pickups, parcels for the next hub and for buyers, but not those someone took", async () => {
  await makeParcel("new", { city: Q7 });
  await makeParcel("near", { city: Q7, atHub: "HCM-Q7" });
  await makeParcel("far", { city: "Cần Thơ", atHub: "HCM-Q7" });
  assert.deepEqual(await need("HCM-Q7"), [1, 1, 1]);
  await giveTo("a", ["near"], "staff", "HCM-Q7");
  assert.deepEqual(await need("HCM-Q7"), [0, 1, 1]);
});

test("a parcel on the road counts at the next hub once it is due there within a day", async () => {
  await makeParcel("far", { city: "Cần Thơ", atHub: "HCM-SORT" });
  await rows("UPDATE shipments SET status = 'in_transit', current_leg_seq = current_leg_seq + 1");
  await rows("UPDATE shipment_legs l SET status = 'in_transit', departed_at = now() FROM shipments s WHERE s.id = l.shipment_id AND l.seq = s.current_leg_seq");
  assert.deepEqual(await need("CT"), [1, 0, 0]);
  await rows("UPDATE shipment_legs SET planned_min = 3000 WHERE status = 'in_transit'");
  assert.deepEqual(await need("CT"), [0, 0, 0]);
});

test("simulated parcels are left out", async () => {
  await makeParcel("near", { city: Q7, atHub: "HCM-Q7" });
  await rows("UPDATE shipments SET sim_speed = 60");
  assert.deepEqual(await need("HCM-Q7"), [0, 0, 0]);
  assert.equal((await at("HCM-Q7")).history, null);
});

test("room is what drivers on duty can still take", async () => {
  await makeDriver("a", "HCM-Q7", { capacity: 5, busy: 2 });
  await makeDriver("off", "HCM-Q7", { capacity: 50, onDuty: false });
  await makeDriver("t", "HCM-Q7", { kind: "truck", capacity: 40 });
  await makeDriver("full", "HCM-Q7", { capacity: 1 });
  await load("full", 3);
  const h = await at("HCM-Q7");
  assert.deepEqual([h.shipperRoom, h.truckRoom, h.shippers, h.shippersOn, h.noShipper], [3, 40, 3, 2, false]);
});

test("a hub is told once in three hours, sees live numbers, and the card goes when people come", async () => {
  await makeParcel("near", { city: Q7, atHub: "HCM-Q7" });
  assert.deepEqual((await tell()).data, { told: true });
  assert.deepEqual((await tell()).data, { told: false });
  const [n] = await notes();
  assert.deepEqual([n.data.toBuyer, n.data.lacks, n.data.shippersOn], [1, "shipper", 0]);
  await makeParcel("near2", { city: Q7, atHub: "HCM-Q7" });
  assert.equal((await notes())[0].data.toBuyer, 2);
  later(3 * HOUR + 60_000);
  assert.deepEqual((await tell()).data, { told: true });
  assert.equal((await notes()).length, 1, "only the newest one is shown");
  await makeDriver("a", "HCM-Q7");
  assert.deepEqual(await notes(), []);
});

test("two calls at once tell the hub once", async () => {
  await makeParcel("near", { city: Q7, atHub: "HCM-Q7" });
  const both = await Promise.all([tell(), tell()]);
  assert.deepEqual(both.map((b) => b.data.told).sort(), [false, true]);
});

test("expected parcels count for three hours only", async () => {
  await makeDriver("a", "HCM-Q7", { capacity: 5 });
  assert.deepEqual((await tell(5)).data, { told: false });
  assert.deepEqual((await tell(6)).data, { told: true });
  assert.deepEqual([(await notes())[0].data.expected, (await notes())[0].data.lacks], [6, "driver"]);
  later(3 * HOUR + 60_000);
  assert.deepEqual(await notes(), []);
});

test("bad input, a wrong secret and the general notes route are refused", async () => {
  for (const e of [-1, 1.5, 1001, "3"]) assert.equal((await tell(e as number)).status, 400, String(e));
  assert.equal((await tell(0, "nope")).status, 400);
  assert.equal((await tell(0, "00000000-0000-4000-8000-000000000000")).status, 404);
  assert.equal((await agent("GET", undefined, "/forecast", "wrong")).status, 401);
  assert.equal((await agent("POST", { hubId: hub["HCM-Q7"], kind: "forecast", data: {}, detail: null }, "/notes")).status, 400);
});

test("history adds up new orders and arrivals by Vietnam hour, and holds nothing about buyers", async () => {
  await makeParcel("near", { city: Q7 });
  await moveTo("near", "HCM-Q7");
  await rows("UPDATE shipments SET created_at = date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh' - interval '30 minutes'");
  await rows("UPDATE tracking_events SET occurred_at = date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh' - interval '23 hours'");
  const { history } = await at("HCM-Q7");
  assert.deepEqual([history.total, history.days, history.span, history.byHour[23], history.byHour[1]], [2, 1, 2, 1, 1]);
  assert.doesNotMatch(JSON.stringify((await agent("GET")).data), /near|Bí Mật|buyer1/);
});

test("an admin sees hubs without a shipper first; hub staff learn it too", async () => {
  await makeDriver("bd", "BD", { onDuty: false });
  await makeParcel("new", { city: Q7 });
  assert.equal((await as("staff", "/admin/staffing")).status, 403);
  let list = (await as("boss", "/admin/staffing", "admin")).data as any[];
  assert.ok(list.find((h) => h.hubCode === "HCM-Q7")!.noShipper);
  assert.ok(!list.some((h) => h.hubCode === "BD" || h.hubCode === "HCM-SORT"));
  assert.equal((await as("staff", "/hub/drivers")).data.noShipper, true);
  await makeDriver("a", "HCM-Q7", { onDuty: false });
  list = (await as("boss", "/admin/staffing", "admin")).data;
  assert.deepEqual([list.at(-1)!.hubCode, list.at(-1)!.noShipper, list.at(-1)!.lacks], ["HCM-Q7", false, "driver"]);
  assert.equal((await as("staff", "/hub/drivers")).data.noShipper, false);
});

test("drivers who are off are asked before the hub hears: the right kind, by day, not who is done for today", async () => {
  const ask = () => agent("POST", { hubId: hub["HCM-Q7"] }, "/forecast/ask");
  const asked = async () => (await rows("SELECT driver_id FROM agent_notes WHERE kind = 'asked_on_duty' ORDER BY 1")).map((r) => r.driver_id);
  const clock = (iso: string) => setNow(() => new Date(iso));
  await makeDriver("done", "HCM-Q7");
  await makeParcel("x", { city: Q7, atHub: "HCM-Q7" });
  const d = await createDispatch("staff", ["x"]);
  await declineOffer((await openOffer(d.id))!.id, "done", { reason: "off", value: null, area: null, text: null });
  await rows("UPDATE shippers SET on_duty = false");
  await makeDriver("s1", "HCM-Q7", { onDuty: false });
  await makeDriver("truck", "HCM-Q7", { kind: "truck", capacity: 90, onDuty: false });
  const day = new Date().toISOString().slice(0, 10);
  clock(`${day}T20:00:00Z`); // 3 at night
  assert.deepEqual((await ask()).data, { asked: 0, waiting: false });
  await rows(`UPDATE dispatch_offers SET answered_at = '${day}T01:00:00Z'`);
  clock(`${day}T02:00:00Z`); // 9 in the morning
  assert.deepEqual((await ask()).data, { asked: 1, waiting: true });
  assert.deepEqual(await asked(), ["s1"]);
  clock(`${day}T02:10:00Z`);
  assert.deepEqual((await ask()).data, { asked: 0, waiting: true });
  clock(`${day}T02:21:00Z`);
  assert.deepEqual((await ask()).data, { asked: 0, waiting: false });
  assert.deepEqual(await asked(), ["s1"]);
  assert.equal((await agent("POST", { hubId: "x" }, "/forecast/ask")).status, 400);
});
