import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { acceptLocation } from "../gps/location";
import { ScanError, assignHubStaff } from "../services/shipments";
import { assignShipper } from "../services/shippers";
import { addLog } from "../dispatch/log";
import { driverLocations, ensureDriverCodes, heldCounts, saveDriverLocation, setDuty, updateProfile } from "../dispatch/drivers";

const rows = async (q: string) => (await getDb().execute(sql.raw(q))).rows as any[];
const is = (status: number, message?: string) => (e: any) =>
  e instanceof ScanError && e.status === status && (message === undefined || e.message === message);
const driver = async (id: string) => (await rows(`SELECT * FROM shippers WHERE user_id = '${id}'`))[0];
/** `n` parcels with one leg carried by `id`. */
const carry = async (id: string, n: number, mode = "road", prefix = "p") => {
  await getDb().execute(sql`WITH s AS (INSERT INTO shipments (order_id, status, buyer_id, shipper_id)
    SELECT ${prefix} || g, ${mode === "last_mile" ? "out_for_delivery" : "at_hub"}, 'b', ${mode === "last_mile" ? id : null}::text
    FROM generate_series(1, ${n}::int) g RETURNING id)
    INSERT INTO shipment_legs (shipment_id, seq, mode, planned_min, carrier_id) SELECT id, 1, ${mode}, 1, ${id} FROM s`);
};
let store: MemoryGpsStore;

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
});
after(teardownTestDb);
beforeEach(async () => {
  store = new MemoryGpsStore();
  setGpsStore(store);
  await resetTables("shipments", "hub_staff", "shippers", "outbox", "dispatch_log", "dispatches");
});

test("new drivers get SP-/XT- codes in order and default capacity 30/300", async () => {
  await assignShipper("a", "HCM-Q7");
  await assignShipper("b", "HCM-Q7");
  await assignShipper("t", "HCM-Q7", { kind: "truck" });
  await assignShipper("t2", "HCM-Q7", { kind: "truck", capacity: 50 });
  assert.deepEqual(
    (await rows(`SELECT code, kind, capacity, on_duty FROM shippers ORDER BY user_id`)).map((r) => Object.values(r)),
    [["SP-001", "shipper", 30, false], ["SP-002", "shipper", 30, false], ["XT-001", "truck", 300, false], ["XT-002", "truck", 50, false]],
  );
});

test("assigning again keeps the driver's code, plate and duty", async () => {
  await assignShipper("a", "HCM-Q7");
  await updateProfile("a", { code: "NV7", plate: "59X1-123.45" });
  await setDuty("a", true);
  await assignShipper("a", "DNAI");
  const d = await driver("a");
  assert.deepEqual([d.code, d.plate, d.on_duty, d.capacity], ["NV7", "59X1-123.45", true, 30]);
});

test("ensureDriverCodes fills rows an older image inserted without a code", async () => {
  await rows(`INSERT INTO shippers (user_id, hub_id) SELECT u, id FROM hubs, unnest(ARRAY['x','y']) u WHERE code = 'HCM-Q7'`);
  assert.equal(await ensureDriverCodes(), 2);
  assert.equal(await ensureDriverCodes(), 0);
  assert.deepEqual((await rows(`SELECT code FROM shippers ORDER BY code`)).map((r) => r.code), ["SP-001", "SP-002"]);
});

test("two drivers assigned at once never share a code", async () => {
  await Promise.all(["a", "b", "c", "d", "e"].map((u) => assignShipper(u, "HCM-Q7")));
  assert.equal((await rows(`SELECT DISTINCT code FROM shippers`)).length, 5);
});

test("a driver named SP-99999999999999999 does not break the next code", async () => {
  await assignShipper("a", "HCM-Q7");
  await updateProfile("a", { code: "SP-99999999999999999" });
  await assignShipper("b", "HCM-Q7");
  assert.equal((await driver("b")).code, "SP-001");
});

test("updateProfile trims, logs old and new values, and 409s on a taken code", async () => {
  await assignShipper("a", "HCM-Q7");
  await assignShipper("b", "HCM-Q7");
  await updateProfile("a", { code: " nv-7 ", plate: " 59x1-123.45 ", vehicleType: " Xe máy " });
  const d = await driver("a");
  assert.deepEqual([d.code, d.plate, d.vehicle_type], ["NV-7", "59X1-123.45", "Xe máy"]);
  const [log] = await rows(`SELECT data FROM dispatch_log WHERE type = 'profile_changed'`);
  assert.deepEqual(log.data.changes.code, { from: "SP-001", to: "NV-7" });
  assert.deepEqual(log.data.changes.plate, { from: null, to: "59X1-123.45" });
  await assert.rejects(() => updateProfile("b", { code: "NV-7" }), is(409, "Mã số này đã có người dùng"));
  await updateProfile("a", { code: "NV-7" });
  assert.equal((await rows(`SELECT 1 FROM dispatch_log WHERE type = 'profile_changed'`)).length, 1);
});

test("updateProfile refuses an empty or over-long value", async () => {
  await assignShipper("a", "HCM-Q7");
  for (const bad of [{}, { code: "  " }, { code: "x".repeat(21) }, { plate: "x".repeat(21) }, { vehicleType: "x".repeat(41) }, { plate: "a\0b" }]) {
    await assert.rejects(() => updateProfile("a", bad), is(400), JSON.stringify(bad));
  }
  await assert.rejects(() => updateProfile("ghost", { code: "A" }), is(403));
});

test("setDuty logs, and turns a sample driver into a real one", async () => {
  await assignShipper("a", "HCM-Q7");
  await rows(`UPDATE shippers SET auto_accept = true, on_duty = true`);
  assert.equal((await setDuty("a", false)).onDuty, false);
  assert.equal((await setDuty("a", true)).autoAccept, false);
  assert.deepEqual((await rows(`SELECT type FROM dispatch_log WHERE type LIKE 'duty%' ORDER BY id`)).map((r) => r.type), ["duty_off", "duty_on"]);
});

test("admin cannot make someone a truck while they hold a last-mile parcel, nor cut capacity below what they hold", async () => {
  await assignShipper("a", "HCM-Q7");
  await carry("a", 2, "last_mile");
  await assert.rejects(() => assignShipper("a", "HCM-Q7", { kind: "truck" }), is(409));
  await assert.rejects(() => assignShipper("a", "HCM-Q7", { capacity: 1 }), is(409));
  await assignShipper("a", "HCM-Q7", { capacity: 2 });
  const d = await driver("a");
  assert.deepEqual([d.kind, d.capacity], ["shipper", 2]);
});

test("heldCounts ignores finished legs and closed orders", async () => {
  await assignShipper("a", "HCM-Q7");
  await carry("a", 4);
  await rows(`UPDATE shipment_legs SET carrier_done_at = now() WHERE shipment_id = (SELECT id FROM shipments WHERE order_id = 'p1')`);
  await rows(`UPDATE shipment_legs SET status = 'done' WHERE shipment_id = (SELECT id FROM shipments WHERE order_id = 'p2')`);
  await rows(`UPDATE shipments SET status = 'cancelled' WHERE order_id = 'p3'`);
  assert.equal((await heldCounts(getDb(), ["a"])).get("a"), 1);
});

test("saveDriverLocation rejects bad coordinates with 400 and a non-driver with 403", async () => {
  await assignShipper("a", "HCM-Q7");
  await setDuty("a", true);
  await assert.rejects(() => saveDriverLocation("a", { lat: 91, lng: 0 }), is(400));
  await assert.rejects(() => saveDriverLocation("a", { lat: "1" as any, lng: 0 }), is(400));
  await assert.rejects(() => saveDriverLocation("ghost", { lat: 1, lng: 1 }), is(403));
  await saveDriverLocation("a", { lat: 10.7, lng: 106.7 });
  assert.equal((await driverLocations(["a", "ghost"])).get("a")!.lat, 10.7);
});

test("a position sent while off duty is not kept", async () => {
  await assignShipper("a", "HCM-Q7");
  await saveDriverLocation("a", { lat: 10.7, lng: 106.7 });
  assert.equal((await driverLocations(["a"])).size, 0);
});

test("driverLocations is empty, not an error, when the store fails", async () => {
  store.failing = true;
  assert.equal((await driverLocations(["a"])).size, 0);
});

test("a GPS point sent for an order also becomes the driver's position", async () => {
  await assignShipper("a", "HCM-Q7");
  await carry("a", 1, "last_mile");
  await acceptLocation("p1", "a", { lat: 10.7, lng: 106.7 });
  assert.equal((await driverLocations(["a"])).get("a")!.lng, 106.7);
});

test("addLog notifies the driver and both hubs' staff once each", async () => {
  await assignHubStaff("s1", "HCM-Q7");
  await assignHubStaff("s2", "DNAI");
  await assignHubStaff("s3", "HN-CG");
  const hub = async (c: string) => (await rows(`SELECT id FROM hubs WHERE code = '${c}'`))[0].id as string;
  const [from, to] = [await hub("HCM-Q7"), await hub("DNAI")];
  await getDb().transaction((tx) =>
    addLog(tx, { type: "handed_over", hubId: from, driverId: "a", notifyHubIds: [from, to], notifyUserIds: ["a"], data: { count: 2 } }),
  );
  const [o] = await rows(`SELECT topic, payload FROM outbox`);
  assert.equal(o.topic, "tracking-events");
  assert.equal(o.payload.type, "dispatch.event");
  assert.equal(o.payload.kind, "handed_over");
  assert.deepEqual([...o.payload.recipients].sort(), ["a", "s1", "s2"]);
  assert.equal((await rows(`SELECT data FROM dispatch_log`))[0].data.count, 2);
});
