import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { load, makeDriver, makeParcel, openOffer, place, rows } from "./helpers/dispatch";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { setUserProfileLookup } from "../lookup/users";
import { assignHubStaff, setNow } from "../services/shipments";
import { acceptOffer, createDispatch, declineOffer } from "../dispatch/engine";
import { clearNameCache } from "../dispatch/views";
import { internalRoutes } from "../routes/tracking.routes";

const app = new Hono().route("/internal", internalRoutes);
const SECRET = "agent-secret-for-tests";
const STAFF = "staff";
let hub = { id: "", lat: 0, lng: 0 };

const agent = async (method: string, path: string, body?: unknown, secret: string | null = SECRET) => {
  const res = await app.request(`/internal/agent${path}`, {
    method,
    headers: { "content-type": "application/json", ...(secret ? { "x-agent-secret": secret } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json()) as any;
  return { status: res.status, data: json.data, message: json.message };
};
const plans = async () => (await agent("GET", "/plans")).data.jobs as any[];
const send = (l: { orderIds: string[]; driverId?: string }) => agent("POST", "/dispatches", { hubId: hub.id, orderIds: l.orderIds, preferredDriverId: l.driverId });
const splitOf = async (id: string) => (await agent("GET", `/dispatches/${id}/split`)).data;
const split = (id: string, loads: { orderIds: string[]; driverId: string }[]) =>
  agent("POST", `/dispatches/${id}/split`, { loads: loads.map((l) => ({ orderIds: l.orderIds, preferredDriverId: l.driverId })), detail: "chia" });
const statusOf = async (id: string) => (await rows(`SELECT status FROM dispatches WHERE id = '${id}'`))[0].status;

/** A parcel at the hub for a buyer this many km north of it; no pin when left out. */
const home = async (id: string, km?: number) => {
  await makeParcel(id, { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" });
  await getDb().execute(sql`UPDATE shipments SET dest_lat = ${km === undefined ? null : hub.lat + km / 111}, dest_lng = ${km === undefined ? null : hub.lng} WHERE order_id = ${id}`);
};
const homes = async (n: number, km = 2) => {
  const ids = Array.from({ length: n }, (_, i) => `o${i}`);
  for (const id of ids) await home(id, km);
  return ids;
};

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  hub = (await rows(`SELECT id, lat, lng FROM hubs WHERE code = 'HCM-Q7'`))[0];
});
after(async () => {
  setUserProfileLookup(null);
  delete process.env.AGENT_SECRET;
  await teardownTestDb();
});
beforeEach(async () => {
  process.env.AGENT_SECRET = SECRET;
  setGpsStore(new MemoryGpsStore());
  clearNameCache();
  setUserProfileLookup(async (id) => ({ name: `tên ${id}`, email: `${id}@test.local` }));
  await resetTables("shipments", "hub_staff", "shippers", "outbox", "dispatch_log", "dispatches", "agent_notes");
  await assignHubStaff(STAFF, "HCM-Q7");
});
afterEach(() => setNow(null));

test("the new routes need the assistant's secret", async () => {
  const id = "00000000-0000-4000-8000-000000000000";
  for (const [m, p] of [["GET", "/plans"], ["GET", `/dispatches/${id}/split`], ["POST", `/dispatches/${id}/split`]]) {
    assert.equal((await agent(m, p, m === "POST" ? {} : undefined, null)).status, 401, p);
  }
  assert.equal((await agent("GET", `/dispatches/${id}/split`)).status, 404);
  assert.equal((await agent("GET", `/dispatches/abc/split`)).status, 404);
});

test("a plan tells who takes what, and nothing about the buyer or the place", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await home("near", 2);
  await home("far", 2.3);
  const [job] = await plans();
  assert.deepEqual([job.legKind, job.count, job.clear, job.rest, job.later], ["last_mile", 2, true, [], []]);
  const [l] = job.options[0].loads;
  assert.deepEqual([l.driverId, l.driverCode, l.orderIds, l.km, l.late], ["a", "A", ["near", "far"], 3, 0]);
  const text = JSON.stringify(job);
  for (const s of ["lat", "lng", "Bí Mật", "buyer1", "seller1", String(hub.lat).slice(0, 6)]) {
    assert.ok(!text.replace(/"late\w*"/g, "").includes(s), s);
  }
});

test("parcels join whoever is loading for the same area, not the nearest free person", async () => {
  await makeDriver("free", "HCM-Q7", { km: 1 });
  await makeDriver("loading", "HCM-Q7", { km: 3 });
  await home("first", 8);
  const d = await createDispatch(STAFF, ["first"], "loading");
  await acceptOffer((await openOffer(d.id))!.id, "loading");
  await home("x", 8.2);
  assert.equal((await plans())[0].options[0].loads[0].driverId, "loading");
});

test("off duty, full, answering another offer, or loaded for another hub: not in the plan", async () => {
  await makeDriver("off", "HCM-Q7", { onDuty: false });
  await makeDriver("full", "HCM-Q7", { capacity: 2, busy: 2, to: "HCM-Q7" });
  await makeDriver("asked", "HCM-Q7");
  await makeDriver("away", "HCM-Q7", { busy: 1, to: "DNAI" });
  await home("one", 2);
  await createDispatch(STAFF, ["one"], "asked");
  await home("x", 2);
  const [job] = await plans();
  assert.deepEqual([job.options, job.later, job.rest], [[], ["x"], []]);
  await makeDriver("ok", "HCM-Q7");
  assert.equal((await plans())[0].options[0].loads[0].driverId, "ok");
});

test("nobody on duty, or no pin: sent today's way", async () => {
  await makeDriver("a", "HCM-Q7", { onDuty: false });
  await home("x", 2);
  assert.deepEqual((await plans())[0].rest, ["x"]);
  await getDb().execute(sql`UPDATE shippers SET on_duty = true`);
  await home("nopin");
  const [job] = await plans();
  assert.deepEqual([job.rest, job.options[0].loads[0].orderIds], [["nopin"], ["x"]]);
});

test("an appointment is planned only once it is near, and then before the others", async () => {
  await makeDriver("a", "HCM-Q7", { capacity: 1 });
  await home("plain", 1);
  await home("agreed", 1);
  const at = Date.now();
  const slot = (h: number) => getDb().execute(sql`UPDATE shipments SET attempts = 1, redeliver_from = ${new Date(at + h * 3_600_000)}, redeliver_to = ${new Date(at + (h + 4) * 3_600_000)}, redeliver_by = 'buyer' WHERE order_id = 'agreed'`);
  await slot(3);
  assert.equal((await plans())[0].count, 1);
  await slot(0.5);
  const [job] = await plans();
  assert.deepEqual([job.options[0].loads[0].orderIds, job.later], [["agreed"], ["plain"]]);
});

test("one truck takes 40 parcels for the same hub in one send", async () => {
  await makeDriver("bike", "HCM-Q7");
  await makeDriver("truck", "HCM-Q7", { kind: "truck", capacity: 300 });
  for (let i = 0; i < 40; i++) await makeParcel(`t${i}`, { shop: "HCM-Q7", city: "Biên Hòa, Đồng Nai", atHub: "HCM-Q7" });
  const jobs = await plans();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].legKind, "transfer");
  assert.deepEqual(jobs[0].options[0].loads.map((l: any) => [l.driverId, l.orderIds.length]), [["truck", 40]]);
  const res = await send(jobs[0].options[0].loads[0]);
  assert.deepEqual([res.status, res.data.offeredTo], [201, "truck"]);
});

test("one person is not planned for twice in the same pass", async () => {
  await makeDriver("only", "HCM-Q7");
  await home("x", 2);
  await makeParcel("road", { city: "Biên Hòa, Đồng Nai", atHub: "HCM-Q7" });
  await makeParcel("shop", { city: "Quận 7, TP. Hồ Chí Minh" });
  const jobs = await plans();
  assert.equal(jobs.length, 3);
  assert.equal(jobs.flatMap((j) => j.options.flatMap((o: any) => o.loads)).length, 1);
  assert.equal(jobs.flatMap((j) => j.later).length, 2);
});

test("a plan sent twice sends each parcel once", async () => {
  await makeDriver("a", "HCM-Q7");
  await homes(3);
  const l = (await plans())[0].options[0].loads[0];
  const both = await Promise.all([send(l), send(l)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  assert.equal((await rows(`SELECT 1 FROM dispatch_items WHERE active`)).length, 3);
  assert.deepEqual(await plans(), []);
});

/** Six parcels that nobody has room for, waiting: two people with room for three each. */
const stuck = async (o: { by?: "hub" } = {}) => {
  await makeDriver("a", "HCM-Q7", { capacity: 6 });
  await makeDriver("b", "HCM-Q7", { capacity: 6 });
  const ids = await homes(6);
  const d = o.by === "hub" ? await createDispatch(STAFF, ids) : (await send({ orderIds: ids })).data;
  for (let x = await openOffer(d.id); x; x = await openOffer(d.id)) {
    await getDb().execute(sql`UPDATE dispatch_offers SET status = 'expired' WHERE id = ${x.id}`);
    await getDb().execute(sql`UPDATE dispatches SET status = 'waiting' WHERE id = ${d.id}`);
  }
  await getDb().execute(sql`UPDATE shippers SET capacity = 3`);
  return { id: d.id as string, ids };
};

test("a load nobody has room for goes out in parts that hold the same parcels", async () => {
  const { id, ids } = await stuck();
  const p = await splitOf(id);
  assert.deepEqual([p.loads.length, p.left, p.loads.flatMap((l: any) => l.orderIds).sort()], [2, [], ids]);
  const res = await split(id, p.loads);
  assert.equal(res.status, 201);
  assert.equal(await statusOf(id), "cancelled");
  assert.equal((await rows(`SELECT 1 FROM dispatch_items WHERE active`)).length, 6);
  assert.deepEqual((await rows(`SELECT driver_id FROM dispatch_offers WHERE status = 'open' ORDER BY 1`)).map((r) => r.driver_id), ["a", "b"]);
  assert.equal((await rows(`SELECT 1 FROM agent_notes WHERE kind = 'auto_sent' AND detail = 'chia'`)).length, 2);
  // Not marked as taken back by the hub: they can go out again by themselves.
  assert.equal((await rows(`SELECT 1 FROM dispatch_log WHERE type = 'dispatch_cancelled'`)).length, 0);
  assert.equal((await split(id, p.loads)).status, 409);
});

test("no split: a hub's own load, one somebody has room for, one still being offered, other parcels", async () => {
  const hubs = await stuck({ by: "hub" });
  assert.equal(await splitOf(hubs.id), null);
  assert.equal((await split(hubs.id, [{ orderIds: hubs.ids.slice(0, 3), driverId: "a" }, { orderIds: hubs.ids.slice(3), driverId: "b" }])).status, 409);
  await getDb().execute(sql`UPDATE dispatches SET created_by = 'agent'`);
  const p = await splitOf(hubs.id);
  assert.equal((await split(hubs.id, [p.loads[0], { ...p.loads[1], orderIds: p.loads[1].orderIds.slice(1) }])).status, 409);
  assert.equal((await split(hubs.id, [p.loads[0], { ...p.loads[1], orderIds: [...p.loads[1].orderIds.slice(1), "ghost"] }])).status, 409);
  assert.equal((await split(hubs.id, [p.loads[0], p.loads[0]])).status, 400);
  assert.equal((await split(hubs.id, [p.loads[0]])).status, 400);
  assert.equal(await statusOf(hubs.id), "waiting");
  await getDb().execute(sql`UPDATE dispatches SET status = 'offering'`);
  assert.equal(await splitOf(hubs.id), null);
  await getDb().execute(sql`UPDATE dispatches SET status = 'waiting'`);
  await makeDriver("big", "HCM-Q7", { capacity: 50 });
  assert.equal(await splitOf(hubs.id), null);
});

test("someone with room who said no does not stand in the way, and is not proposed", async () => {
  const { id } = await stuck();
  await makeDriver("big", "HCM-Q7", { capacity: 50 });
  const [d] = await rows(`SELECT round FROM dispatches WHERE id = '${id}'`);
  await getDb().execute(sql`INSERT INTO dispatch_offers (dispatch_id, driver_id, round, was_busy, status, expires_at) VALUES (${id}, 'big', ${d.round}, false, 'declined', now())`);
  const p = await splitOf(id);
  assert.deepEqual(p.loads.map((l: any) => l.driverId).sort(), ["a", "b"]);
});
