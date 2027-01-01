import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { giveTo, makeDriver, makeParcel, moveTo, place, rows } from "./helpers/dispatch";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { sql } from "drizzle-orm";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { setUserProfileLookup } from "../lookup/users";
import { driverAsks } from "../dispatch/agent";
import { daysLate, promiseDays, promisedBy } from "../routing/promise";
import { applyScan, assignHubStaff, setNow } from "../services/shipments";
import trackingRoutes, { internalRoutes } from "../routes/tracking.routes";

const app = new Hono().route("/api/tracking", trackingRoutes).route("/internal", internalRoutes);
const SECRET = "agent-secret-for-tests";
const DAY = 86_400_000;
const Q7 = "Quận 7, TP. Hồ Chí Minh";
const hub: Record<string, string> = {};

const agent = async (method: string, p: string, body?: unknown, secret = SECRET) => {
  const res = await app.request(`/internal/agent${p}`, {
    method,
    headers: { "content-type": "application/json", "x-agent-secret": secret },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: ((await res.json()) as any).data };
};
const late = async () => (await agent("GET", "/late")).data as any[];
const tell = (orderIds: string[], hubId = hub["HCM-Q7"]) => agent("POST", "/late", { hubId, orderIds, detail: "chi tiết" });
const as = async (user: string, p: string) =>
  ((await (await app.request(`/api/tracking${p}`, { headers: { "x-user-id": user } })).json()) as any).data;
const lateNotes = async (staff = "staff") => ((await as(staff, "/hub/agent-notes")) as any[]).filter((n) => n.kind === "late");
const daysAhead = (n: number) => {
  const at = new Date(Date.now() + n * DAY);
  setNow(() => at);
};

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  for (const h of await rows("SELECT id, code FROM hubs")) hub[h.code] = h.id;
});
after(async () => {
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

test("the number of days follows the distance", () => {
  const hcm = { province: "Hồ Chí Minh", country: "VN" };
  assert.equal(promiseDays(hcm, hcm, 20), 1);
  assert.equal(promiseDays(hcm, { province: "Cần Thơ", country: "VN" }, 350), 3);
  assert.equal(promiseDays(hcm, { province: "Hà Nội", country: "VN" }, 351), 5);
  assert.equal(promiseDays({ province: "Seoul", country: "KR" }, hcm, 10), 7);
});

test("a promise ends with the day in Vietnam, and late starts the next one", () => {
  // 23:30 on the 29th in Vietnam, and 00:30 on the 30th.
  assert.equal(promisedBy(new Date("2026-12-29T16:30:00Z"), 1).toISOString(), "2026-12-30T16:59:59.999Z");
  assert.equal(promisedBy(new Date("2026-12-29T17:30:00Z"), 1).toISOString(), "2026-12-31T16:59:59.999Z");
  const due = new Date("2026-12-30T16:59:59.999Z");
  assert.equal(daysLate(due, due), 0);
  assert.equal(daysLate(due, new Date("2026-12-30T17:00:00Z")), 1);
  assert.equal(daysLate(due, new Date("2027-01-01T17:00:00Z")), 3);
  assert.equal(daysLate(null, new Date()), 0);
});

test("the promise is set with the order, survives scans, and the migration gives old orders the same", async () => {
  const cities: Record<string, string> = { same: Q7, near: "Cần Thơ", far: "Hà Nội" };
  for (const [o, city] of Object.entries(cities)) await makeParcel(o, { city });
  const read = () => rows("SELECT order_id, promised_at, created_at FROM shipments ORDER BY order_id");
  const before = await read();
  const days = Object.fromEntries(before.map((r) => [r.order_id, Math.floor((+new Date(r.promised_at) - +new Date(r.created_at)) / DAY)]));
  assert.deepEqual(days, { same: 1, near: 3, far: 5 });
  await moveTo("near", "HCM-SORT");
  assert.deepEqual(await read(), before);

  await rows("UPDATE shipments SET promised_at = NULL");
  await rows("INSERT INTO shipments (order_id, status) VALUES ('gone', 'cancelled')");
  const file = readFileSync(path.join(__dirname, "../db/migrations/0006_late_orders.sql"), "utf8");
  await getDb().execute(sql.raw(file.slice(file.indexOf("UPDATE"))));
  const again = await read();
  assert.equal(again.find((r) => r.order_id === "gone").promised_at, null);
  assert.deepEqual(again.filter((r) => r.order_id !== "gone").map((r) => +new Date(r.promised_at)), before.map((r) => +new Date(r.promised_at)));
});

test("only parcels past their day are late, each for the hub that has to act", async () => {
  await makeParcel("shop", { city: Q7 });
  await makeParcel("rest", { city: Q7, atHub: "HCM-Q7" });
  await makeParcel("road", { city: "Biên Hòa, Đồng Nai", atHub: "HCM-Q7" });
  await applyScan({ orderId: "road", type: "departed_hub", actor: { id: "s", role: "system", hubId: null } });
  await makeParcel("door", { city: Q7, atHub: "HCM-Q7" });
  await giveTo("a", ["door"], "staff", "HCM-Q7");
  await applyScan({ orderId: "door", type: "out_for_delivery", actor: { id: "s", role: "system", hubId: null } });
  await makeParcel("done", { city: Q7, atHub: "HCM-Q7" });
  for (const type of ["out_for_delivery", "delivered"] as const) {
    await applyScan({ orderId: "done", type, actor: { id: "s", role: "system", hubId: null } });
  }
  await makeParcel("sim", { city: Q7 });
  await rows("UPDATE shipments SET sim_speed = 600 WHERE order_id = 'sim'");
  assert.deepEqual(await late(), []);
  daysAhead(2);
  assert.deepEqual((await late()).map((p) => p.orderId).sort(), ["door", "rest", "shop"]);
  daysAhead(5);
  const by = Object.fromEntries((await late()).map((p) => [p.orderId, p]));
  assert.deepEqual(Object.keys(by).sort(), ["door", "rest", "road", "shop"]);
  assert.equal(by.road.hubId, hub["HCM-SORT"]);
  for (const o of ["door", "rest", "shop"]) assert.equal(by[o].hubId, hub["HCM-Q7"], o);
  assert.equal(by.door.driverCode, "A");
  assert.equal(by.rest.daysLate, 4);
  const text = JSON.stringify(by);
  for (const secret of ["Bí Mật", "buyer1", "seller1", "21.03"]) assert.ok(!text.includes(secret), secret);
});

test("a hub hears about a parcel once a day, and only what is really late and its own", async () => {
  await makeParcel("o1", { city: Q7, atHub: "HCM-Q7" });
  await makeParcel("o2", { city: "Hà Nội", atHub: "HCM-Q7" });
  daysAhead(2);
  assert.deepEqual((await tell(["o1"], hub.DNAI)).data.told, []);
  assert.deepEqual((await tell(["o1", "o2", "unknown"])).data.told, ["o1"]);
  assert.deepEqual((await tell(["o1"])).data.told, []);
  assert.deepEqual(await late(), []);
  const [n, ...more] = await lateNotes();
  assert.equal(more.length, 0);
  assert.equal(n.data.count, 1);
  assert.equal(n.detail, "chi tiết");
  daysAhead(3.1);
  assert.equal((await late()).length, 1);
});

test("a note goes away once its parcels are delivered", async () => {
  for (const o of ["o1", "o2"]) await makeParcel(o, { city: Q7, atHub: "HCM-Q7" });
  daysAhead(2);
  await tell(["o1", "o2"]);
  const deliver = async (orderId: string) => {
    for (const type of ["out_for_delivery", "delivered"] as const) {
      await applyScan({ orderId, type, actor: { id: "s", role: "system", hubId: null } });
    }
  };
  await deliver("o1");
  assert.deepEqual((await lateNotes())[0].data, { count: 1, orderIds: ["o2"] });
  await deliver("o2");
  assert.deepEqual(await lateNotes(), []);
});

test("the hub list and the buyer see how late; a delivered order is not late", async () => {
  await makeParcel("o1", { city: Q7, atHub: "HCM-Q7" });
  assert.equal((await as("buyer1", "/orders/o1"))?.daysLate, 0);
  daysAhead(3);
  assert.equal((await as("staff", "/hub/me")).shipments[0].daysLate, 2);
  const view = await as("buyer1", "/orders/o1");
  assert.equal(view.daysLate, 2);
  assert.ok(view.promisedAt);
  for (const type of ["out_for_delivery", "delivered"] as const) {
    await applyScan({ orderId: "o1", type, actor: { id: "s", role: "system", hubId: null } });
  }
  assert.equal((await as("buyer1", "/orders/o1")).daysLate, 0);
});

test("late parcels are first in the queue for sending", async () => {
  await makeParcel("far", { city: "Hà Nội", atHub: "HCM-Q7" });
  await makeParcel("near", { city: Q7, atHub: "HCM-Q7" });
  assert.deepEqual((await agent("GET", "/queue")).data.parcels.map((p: any) => p.orderId), ["near", "far"]);
});

test("the routes need the secret and refuse bad input; the general note route cannot fake one", async () => {
  assert.equal((await agent("GET", "/late", undefined, "wrong")).status, 401);
  assert.equal((await agent("POST", "/late", {}, "wrong")).status, 401);
  for (const bad of [{}, { hubId: hub["HCM-Q7"], orderIds: [] }, { hubId: "x", orderIds: ["o"] }, { hubId: hub["HCM-Q7"], orderIds: ["o", "o"] }]) {
    assert.equal((await agent("POST", "/late", bad)).status, 400);
  }
  assert.equal((await agent("POST", "/notes", { hubId: hub["HCM-Q7"], kind: "late" })).status, 400);
});

test("the driver who has a late parcel is reminded once a day, on duty or not, until it is done", async () => {
  const remind = (orderIds: string[], h = hub["HCM-Q7"]) => agent("POST", "/late/drivers", { hubId: h, orderIds });
  await makeParcel("o1", { city: Q7, atHub: "HCM-Q7" });
  await makeParcel("o2", { city: Q7, atHub: "HCM-Q7" });
  await makeParcel("free", { city: Q7, atHub: "HCM-Q7" });
  await giveTo("a", ["o1", "o2"], "staff", "HCM-Q7");
  assert.deepEqual((await remind(["o1"])).data.reminded, [], "not late yet");
  daysAhead(2);
  assert.deepEqual((await remind(["o1"], hub.DNAI)).data.reminded, []);
  assert.deepEqual((await remind(["o1", "o2", "free"])).data.reminded.sort(), ["o1", "o2"]);
  assert.deepEqual((await remind(["o1", "o2"])).data.reminded, []);
  const by = Object.fromEntries((await late()).map((p) => [p.orderId, p.driverToldAt !== null]));
  assert.deepEqual(by, { o1: true, o2: true, free: false });
  assert.deepEqual((await driverAsks("a")).map((x) => [x.late, x.count]), [[true, 2]]);
  await rows("UPDATE shippers SET on_duty = false WHERE user_id = 'a'");
  assert.equal((await driverAsks("a")).length, 1);
  await applyScan({ orderId: "o1", type: "out_for_delivery", actor: { id: "s", role: "system", hubId: null } });
  await applyScan({ orderId: "o1", type: "delivered", actor: { id: "s", role: "system", hubId: null } });
  assert.equal((await driverAsks("a"))[0].count, 1);
  assert.equal((await lateNotes()).length, 0, "the hub was not told");
  assert.equal((await agent("POST", "/notes", { hubId: hub["HCM-Q7"], kind: "hurry", driverId: "a" })).status, 400);
});

test("how long the driver needs is kept with the reminder and worked out again as they move", async () => {
  await makeParcel("o1", { city: Q7, atHub: "HCM-Q7" });
  const [h] = await rows("SELECT lat, lng FROM hubs WHERE code = 'HCM-Q7'");
  await rows(`UPDATE shipments SET dest_lat = ${h.lat + 20 / 111}, dest_lng = ${h.lng} WHERE order_id = 'o1'`);
  await giveTo("a", ["o1"], "staff", "HCM-Q7");
  daysAhead(2);
  await applyScan({ orderId: "o1", type: "out_for_delivery", actor: { id: "s", role: "system", hubId: null } });
  await place("a", "HCM-Q7", 0);
  const [before] = await late();
  assert.ok(before.driverMin > 55, String(before.driverMin));
  assert.equal(before.driverToldMin, null);
  await agent("POST", "/late/drivers", { hubId: hub["HCM-Q7"], orderIds: ["o1"] });
  await place("a", "HCM-Q7", 17);
  const [after] = await late();
  assert.equal(after.driverToldMin, before.driverMin);
  assert.ok(after.driverMin < 25, String(after.driverMin));
  for (const k of ["lat", "lng", "carrierId"]) assert.ok(!(k in after), k);
});
