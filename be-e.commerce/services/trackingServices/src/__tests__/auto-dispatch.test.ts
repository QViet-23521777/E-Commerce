import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { makeDriver, makeParcel, openOffer, rows } from "./helpers/dispatch";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { setUserProfileLookup } from "../lookup/users";
import { applyScan, assignHubStaff, setNow } from "../services/shipments";
import { acceptOffer, cancelDispatch, createDispatch, declineOffer } from "../dispatch/engine";
import { clearNameCache } from "../dispatch/views";
import trackingRoutes, { internalRoutes } from "../routes/tracking.routes";

const app = new Hono().route("/api/tracking", trackingRoutes).route("/internal", internalRoutes);
const SECRET = "agent-secret-for-tests";
const STAFF = "staff";
const NEAR = { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" };
let hubId = "";

const agent = async (method: string, path: string, body?: unknown, secret: string | null = SECRET) => {
  const res = await app.request(`/internal/agent${path}`, {
    method,
    headers: { "content-type": "application/json", ...(secret ? { "x-agent-secret": secret } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json()) as any;
  return { status: res.status, data: json.data, message: json.message };
};
const queue = async () => (await agent("GET", "/queue")).data;
const ready = async () => (await queue()).parcels.map((p: any) => p.orderId).sort();
const sendOut = (orderIds: string[], o: Record<string, unknown> = {}) => agent("POST", "/dispatches", { hubId, orderIds, ...o });
const group = (dispatchIds: string[]) => agent("POST", "/dispatches/group", { dispatchIds, detail: "gom" });
const hubNotes = async () => {
  const res = await app.request("/api/tracking/hub/agent-notes", { headers: { "x-user-id": STAFF } });
  return ((await res.json()) as any).data as any[];
};
const statusOf = async (id: string) => (await rows(`SELECT status FROM dispatches WHERE id = '${id}'`))[0].status;

/** Two loads of one parcel each that the hub's only driver "a" turned down. */
const twoWaiting = async (): Promise<[string, string]> => {
  await makeDriver("a", "HCM-Q7");
  const out: string[] = [];
  for (const o of ["o1", "o2"]) {
    await makeParcel(o, NEAR);
    const d = (await sendOut([o])).data;
    await declineOffer((await openOffer(d.id))!.id, "a");
    assert.equal(await statusOf(d.id), "waiting");
    out.push(d.id);
  }
  return out as [string, string];
};

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  hubId = (await rows(`SELECT id FROM hubs WHERE code = 'HCM-Q7'`))[0].id;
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

test("the three routes need the assistant's secret", async () => {
  for (const [m, p] of [["GET", "/queue"], ["POST", "/dispatches"], ["POST", "/dispatches/group"]]) {
    assert.equal((await agent(m, p, m === "POST" ? {} : undefined, null)).status, 401, p);
  }
});

test("the queue blurs where the buyer lives and names nobody", async () => {
  await makeParcel("o1", NEAR);
  await rows(`UPDATE shipments SET dest_lat = 10.73456, dest_lng = 106.71234`);
  const q = await queue();
  assert.deepEqual(q.parcels[0].points, [{ lat: 10.73, lng: 106.71 }]);
  assert.equal(q.parcels[0].legKind, "last_mile");
  const text = JSON.stringify(q);
  for (const secret of ["Bí Mật", "buyer1", "seller1", "10.7345"]) assert.ok(!text.includes(secret), secret);
});

test("an order without a pin has no point; a pickup is known by its shop only", async () => {
  await makeParcel("o1", NEAR);
  await rows(`UPDATE shipments s SET dest_lat = h.lat, dest_lng = h.lng FROM hubs h WHERE h.code = 'HCM-Q7'`);
  await makeParcel("o2", { city: NEAR.city });
  await makeParcel("o3", { city: NEAR.city });
  const q = await queue();
  const by = (id: string) => q.parcels.find((p: any) => p.orderId === id);
  assert.deepEqual(by("o1").points, []);
  assert.equal(by("o2").legKind, "pickup");
  assert.equal(by("o2").hubId, hubId);
  assert.match(by("o2").shop, /^[0-9a-f]{12}$/);
  assert.equal(by("o2").shop, by("o3").shop);
});

test("a parcel is sent out once, offered to the driver, and the hub reads the history", async () => {
  await makeDriver("a", "HCM-Q7");
  await makeParcel("o1", NEAR);
  const d = await sendOut(["o1"], { detail: "Kiện sẵn sàng nên giao ngay." });
  assert.equal(d.status, 201);
  assert.equal(d.data.offeredTo, "a");
  assert.deepEqual(await ready(), []);
  assert.equal((await sendOut(["o1"])).status, 409);
  let [n] = await hubNotes();
  assert.deepEqual([n.kind, n.data, n.outcome], ["auto_sent", { count: 1 }, { status: "offering", driverCode: null }]);
  await acceptOffer((await openOffer(d.data.id))!.id, "a");
  [n] = await hubNotes();
  assert.deepEqual(n.outcome, { status: "accepted", driverCode: "A" });
  const q = await queue();
  assert.deepEqual(q.loading.map((l: any) => [l.driverId, l.driverCode, l.count]), [["a", "A", 1]]);
  // Once it leaves the hub, the driver is no longer someone to add parcels to.
  await applyScan({ orderId: "o1", type: "out_for_delivery", actor: { id: STAFF, role: "hub_staff", hubId } });
  assert.deepEqual((await queue()).loading, []);
});

test("the preferred driver is asked first, but one who cannot take it is passed over", async () => {
  await makeDriver("near", "HCM-Q7", { km: 1 });
  await makeDriver("far", "HCM-Q7", { km: 9 });
  await makeDriver("off", "HCM-Q7", { onDuty: false });
  for (const o of ["o1", "o2", "o3"]) await makeParcel(o, NEAR);
  assert.equal((await sendOut(["o1"], { preferredDriverId: "far" })).data.offeredTo, "far");
  assert.equal((await sendOut(["o2"], { preferredDriverId: "off" })).data.offeredTo, "near");
  assert.equal((await sendOut(["o3"], { preferredDriverId: "ghost" })).status, 201);
});

test("a parcel the hub took back is left to the hub, also when the assistant is late", async () => {
  await makeDriver("a", "HCM-Q7");
  await makeParcel("o1", NEAR);
  const d = (await sendOut(["o1"])).data;
  await cancelDispatch(STAFF, d.id);
  assert.deepEqual(await ready(), []);
  assert.equal((await sendOut(["o1"])).status, 409);
  assert.equal((await createDispatch(STAFF, ["o1"])).status, "offering", "the hub still can");
});

test("a failed delivery and a simulated parcel are left alone", async () => {
  await makeParcel("o1", NEAR);
  await makeParcel("o2", NEAR);
  await makeParcel("o3", NEAR);
  await rows(`UPDATE shipments SET attempts = 1 WHERE order_id = 'o1'`);
  await rows(`UPDATE shipments SET sim_speed = 60 WHERE order_id = 'o2'`);
  assert.deepEqual(await ready(), ["o3"]);
  assert.equal((await sendOut(["o1"])).status, 409);
});

test("a refused load leaves nothing behind", async () => {
  await makeParcel("o1", NEAR);
  assert.equal((await sendOut(["o1"])).status, 409, "the hub has no driver");
  assert.deepEqual(await rows(`SELECT id FROM dispatches`), []);
  assert.deepEqual(await rows(`SELECT id FROM agent_notes`), []);
  assert.deepEqual(await ready(), ["o1"]);
  for (const body of [{ hubId: "x", orderIds: ["o1"] }, { hubId, orderIds: [] }, { hubId, orderIds: ["o1", "o1"] }, { hubId, orderIds: Array.from({ length: 1001 }, (_, i) => `p${i}`) }]) {
    assert.equal((await agent("POST", "/dispatches", body)).status, 400);
  }
});

test("loads nobody took become one, and everyone is asked again", async () => {
  const [one, two] = await twoWaiting();
  assert.deepEqual((await queue()).waiting.map((w: any) => [w.dispatchId, w.count]), [[one, 1], [two, 1]]);
  const g = await group([two, one]);
  assert.equal(g.status, 200);
  assert.deepEqual([g.data.id, g.data.orderIds, g.data.offeredTo], [one, ["o1", "o2"], "a"]);
  assert.equal(await statusOf(two), "cancelled");
  assert.deepEqual(await ready(), [], "a grouped parcel is not sent out a second time");
  assert.equal((await hubNotes())[0].kind, "grouped");
  await acceptOffer((await openOffer(one))!.id, "a");
  assert.equal((await rows(`SELECT count(*)::int n FROM shipment_legs WHERE carrier_id = 'a'`))[0].n, 2);
});

test("the same load is grouped again only after ten minutes", async () => {
  const [one, two] = await twoWaiting();
  await group([one, two]);
  await declineOffer((await openOffer(one))!.id, "a");
  await makeParcel("o3", NEAR);
  const three = (await sendOut(["o3"])).data.id;
  await declineOffer((await openOffer(three))!.id, "a");
  assert.equal((await group([one, three])).status, 429);
  assert.equal(await statusOf(three), "waiting");
  setNow(() => new Date(Date.now() + 11 * 60_000));
  assert.deepEqual((await group([one, three])).data.orderIds, ["o1", "o2", "o3"]);
});

test("grouping is refused, and undone, when nobody has room for all of it", async () => {
  const [one, two] = await twoWaiting();
  await rows(`UPDATE shippers SET capacity = 1`);
  assert.equal((await group([one, two])).status, 409);
  assert.deepEqual([await statusOf(one), await statusOf(two)], ["waiting", "waiting"]);
  assert.equal((await queue()).waiting.length, 2);
});

test("a load being offered, or going elsewhere, is not grouped", async () => {
  const [one, two] = await twoWaiting();
  await makeDriver("b", "HCM-Q7");
  await makeParcel("o3", NEAR);
  const offered = (await sendOut(["o3"])).data.id;
  assert.equal((await group([one, offered])).status, 409);
  await rows(`UPDATE dispatches SET leg_kind = 'transfer' WHERE id = '${two}'`);
  assert.equal((await group([one, two])).status, 409);
  assert.equal((await group([one])).status, 400);
});
