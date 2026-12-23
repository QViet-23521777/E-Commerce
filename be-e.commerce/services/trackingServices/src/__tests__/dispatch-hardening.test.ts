import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { giveTo, load, makeDriver, makeParcel, openOffer, rows } from "./helpers/dispatch";
import { GpsPoint, MemoryGpsStore, setGpsStore } from "../gps/store";
import { setSellerAddressLookup } from "../lookup/seller";
import { ScanError, applyScan, assignHubStaff, setNow } from "../services/shipments";
import { assignShipper, removeShipper } from "../services/shippers";
import { updateProfile } from "../dispatch/drivers";
import { acceptOffer, cancelDispatch, createDispatch, declineOffer, dueDispatches, retryDispatch, tickDispatches } from "../dispatch/engine";
import { handOver, markArrived } from "../dispatch/custody";
import { reconcileDispatches } from "../dispatch/reconcile";

// Cases an independent review of the dispatch engine found missing.

const is = (status: number) => (e: any) => {
  assert.ok(e instanceof ScanError, String(e?.stack ?? e));
  assert.equal(e.status, status, e.message);
  return true;
};
const STAFF = "staff";
const NEAR = { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" };
const system = { id: "system", role: "system" as const, hubId: null };
const leg = async (o: string, seq: number) =>
  (await rows(`SELECT l.* FROM shipment_legs l JOIN shipments s ON s.id = l.shipment_id WHERE s.order_id = '${o}' AND seq = ${seq}`))[0];
const statusOf = async (id: string) => (await rows(`SELECT status FROM dispatches WHERE id = '${id}'`))[0].status;
let clock = 0;

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
});
after(async () => {
  setSellerAddressLookup(null);
  await teardownTestDb();
});
beforeEach(async () => {
  setGpsStore(new MemoryGpsStore());
  clock = Date.parse("2026-12-16T10:00:00Z");
  setNow(() => new Date(clock));
  await resetTables("shipments", "hub_staff", "shippers", "outbox", "dispatch_log", "dispatches");
  await assignHubStaff(STAFF, "HCM-Q7");
});
afterEach(() => {
  setNow(null);
  delete process.env.REQUIRE_CARRIER;
});

// ---- after a rollback to an image that knows nothing of dispatches

test("a parcel the old image moved on is not stuck after rolling forward", async () => {
  process.env.REQUIRE_CARRIER = "true";
  await makeParcel("o1", { city: "Biên Hòa, Đồng Nai", atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  await giveTo("a", ["o1"], STAFF, "HCM-Q7");
  // What the old image's scans write: the leg is done, the parcel rests at the next hub.
  await rows(`UPDATE shipment_legs SET status = 'done' WHERE seq = 2`);
  await rows(`UPDATE shipments SET current_leg_seq = 2, status = 'at_hub'`);
  await reconcileDispatches();
  const next = (await rows(`SELECT h.code FROM shipment_legs l JOIN hubs h ON h.id = l.from_hub_id WHERE seq = 3`))[0].code;
  await assignHubStaff("next", next);
  await makeDriver("b", next);
  assert.equal((await createDispatch("next", ["o1"])).offeredTo, "b");
});

test("reconcile releases orders the old image cancelled, and carriers left on a pending leg", async () => {
  for (const o of ["gone", "back"]) await makeParcel(o, NEAR);
  await makeDriver("a", "HCM-Q7");
  const d = await createDispatch(STAFF, ["gone"]);
  await rows(`UPDATE shipments SET status = 'cancelled' WHERE order_id = 'gone'`);
  await rows(`UPDATE shipment_legs SET carrier_id = 'a' WHERE seq = 2 AND shipment_id = (SELECT id FROM shipments WHERE order_id = 'back')`);
  await reconcileDispatches();
  await tickDispatches();
  assert.equal(await statusOf(d.id), "cancelled");
  assert.equal((await createDispatch(STAFF, ["back"])).status, "offering");
});

test("reconcile names the shipper of a last mile the old image started, and leaves sound data alone", async () => {
  for (const o of ["old", "held", "asked"]) await makeParcel(o, NEAR);
  await makeDriver("a", "HCM-Q7");
  await giveTo("a", ["held"], STAFF, "HCM-Q7");
  const d = await createDispatch(STAFF, ["asked"]);
  await rows(`UPDATE shipments SET status = 'out_for_delivery', current_leg_seq = 2, shipper_id = 'a' WHERE order_id = 'old'`);
  await rows(`UPDATE shipment_legs SET status = 'in_transit' WHERE seq = 2 AND shipment_id = (SELECT id FROM shipments WHERE order_id = 'old')`);
  await reconcileDispatches();
  await reconcileDispatches();
  assert.equal((await leg("old", 2)).carrier_id, "a");
  assert.equal((await leg("held", 2)).carrier_id, "a");
  assert.equal((await rows(`SELECT 1 FROM dispatch_items WHERE active`)).length, 2);
  assert.ok(await openOffer(d.id));
});

test("a last mile the old image gave to someone else belongs to that shipper", async () => {
  await makeParcel("o1", NEAR);
  await makeDriver("a", "HCM-Q7");
  await makeDriver("b", "HCM-Q7");
  await giveTo("a", ["o1"], STAFF, "HCM-Q7");
  await rows(`UPDATE shipments SET status = 'out_for_delivery', current_leg_seq = 2, shipper_id = 'b'`);
  await rows(`UPDATE shipment_legs SET status = 'in_transit' WHERE seq = 2`);
  await reconcileDispatches();
  assert.equal((await leg("o1", 2)).carrier_id, "b");
});

// ---- codes

test("a driver calling themselves SP-999999 does not stop new drivers from getting a code", async () => {
  await assignShipper("a", "HCM-Q7");
  await updateProfile("a", { code: "SP-999999" });
  for (const id of ["b", "c", "d"]) await assignShipper(id, "HCM-Q7");
  assert.deepEqual((await rows(`SELECT code FROM shippers ORDER BY user_id`)).map((r) => r.code), ["SP-999999", "SP-001", "SP-002", "SP-003"]);
});

// ---- the loop

test("an idle second looks at nothing: only due, unanswered or empty dispatches are handled", async () => {
  for (const o of ["o1", "o2"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  const offered = await createDispatch(STAFF, ["o1"]);
  const waiting = await createDispatch(STAFF, ["o2"]);
  assert.equal(waiting.status, "waiting");
  assert.deepEqual(await dueDispatches(false), []);
  assert.deepEqual(await dueDispatches(true), [waiting.id]);
  clock += 300_000;
  assert.deepEqual(await dueDispatches(false), [offered.id]);
  clock -= 300_000;
  await rows(`UPDATE dispatch_items SET active = false WHERE dispatch_id = '${waiting.id}'`);
  assert.deepEqual(await dueDispatches(false), [waiting.id]);
});

test("a sample driver's offer is due after 10 s", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7", { autoAccept: true });
  const d = await createDispatch(STAFF, ["o1"]);
  assert.deepEqual(await dueDispatches(false), []);
  clock += 10_000;
  assert.deepEqual(await dueDispatches(false), [d.id]);
});

test("a hanging Redis is asked once, not once per dispatch", async () => {
  let asked = 0;
  class Hanging extends MemoryGpsStore {
    async getDrivers(): Promise<Map<string, GpsPoint>> {
      asked++;
      throw new Error("timed out");
    }
  }
  setGpsStore(new Hanging());
  await makeDriver("a", "HCM-Q7", { busy: 5 });
  for (const o of ["o1", "o2", "o3"]) {
    await makeParcel(o, { atHub: "HCM-Q7" });
    await createDispatch(STAFF, [o]);
  }
  await tickDispatches();
  assert.equal(asked, 1);
});

// ---- races

test("removing a driver locks all their parcels in order, also those reported arrived", async () => {
  // Taking them out of order would deadlock with a hub dispatching the same parcels.
  for (const o of ["p-a", "p-b"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeDriver("d", "HCM-Q7");
  await handOver(STAFF, await giveTo("d", ["p-a", "p-b"], STAFF, "HCM-Q7"), ["p-a"]);
  await markArrived("p-a", "d");
  let removing: Promise<void> | undefined;
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`SELECT 1 FROM shipments WHERE order_id = 'p-a' FOR UPDATE`);
    removing = removeShipper("d");
    await new Promise((r) => setTimeout(r, 500));
    // It must be waiting for p-a without holding p-b.
    await tx.execute(sql`SELECT 1 FROM shipments WHERE order_id = 'p-b' FOR UPDATE NOWAIT`);
  });
  await removing;
  assert.equal((await leg("p-b", 2)).carrier_id, null);
});

test("a handover never sends a parcel whose driver changed meanwhile", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  await giveTo("a", ["o1"], STAFF, "HCM-Q7");
  const hub = (await rows(`SELECT id FROM hubs WHERE code = 'HCM-Q7'`))[0].id;
  await assert.rejects(
    () => applyScan({ orderId: "o1", type: "departed_hub", actor: { id: STAFF, role: "hub_staff", hubId: hub }, carrierId: "someone-else" }),
    is(409),
  );
  for (let i = 0; i < 15; i++) {
    await makeParcel(`h${i}`, { atHub: "HCM-Q7" });
    const id = await giveTo("a", [`h${i}`], STAFF, "HCM-Q7");
    await Promise.allSettled([handOver(STAFF, id), cancelDispatch(STAFF, id)]);
    const l = await leg(`h${i}`, 2);
    assert.ok(l.status === "pending" ? l.carrier_id === null : l.carrier_id === "a", JSON.stringify(l));
  }
});

test("removing a driver withdraws the offer they had not answered", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7", { km: 1 });
  await makeDriver("b", "HCM-Q7", { km: 2 });
  const d = await createDispatch(STAFF, ["o1"]);
  await removeShipper("a");
  assert.equal(await openOffer(d.id), undefined);
  await tickDispatches();
  assert.equal((await openOffer(d.id))!.driver_id, "b");
});

// ---- rules no other test would miss

test("someone made a truck after the offer cannot accept a last mile", async () => {
  await makeParcel("o1", NEAR);
  await makeDriver("a", "HCM-Q7");
  const o = (await openOffer((await createDispatch(STAFF, ["o1"])).id))!;
  await rows(`UPDATE shippers SET kind = 'truck'`);
  await assert.rejects(() => acceptOffer(o.id, "a"), is(409));
  assert.equal((await leg("o1", 2)).carrier_id, null);
});

test("retry no longer favours the driver the hub named first", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("near", "HCM-Q7", { km: 1 });
  await makeDriver("named", "HCM-Q7", { km: 9 });
  const d = await createDispatch(STAFF, ["o1"], "named");
  await declineOffer((await openOffer(d.id))!.id, "named");
  await retryDispatch(STAFF, d.id);
  assert.equal((await openOffer(d.id))!.driver_id, "near");
});

test("flying parcels do not make their destination's road drivers of other hubs eligible", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("mine", "HCM-Q7");
  await makeDriver("pilot", "DNAI", { busy: 3, to: "HCM-SORT" });
  await rows(`UPDATE shipment_legs SET mode = 'air' WHERE carrier_id = 'pilot'`);
  const d = await createDispatch(STAFF, ["o1"]);
  await declineOffer((await openOffer(d.id))!.id, "mine");
  assert.equal(await openOffer(d.id), undefined);
});

test("the time a driver reported arriving survives the hub's later scan", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  await handOver(STAFF, await giveTo("a", ["o1"], STAFF, "HCM-Q7"));
  await markArrived("o1", "a");
  const reported = new Date((await leg("o1", 2)).carrier_done_at).getTime();
  clock += 3_600_000;
  await applyScan({ orderId: "o1", type: "arrived_hub", actor: system });
  assert.equal(new Date((await leg("o1", 2)).carrier_done_at).getTime(), reported);
});

test("moving a driver and making them a truck works in one step when the move frees their last mile", async () => {
  await makeParcel("o1", NEAR);
  await makeDriver("a", "HCM-Q7");
  await giveTo("a", ["o1"], STAFF, "HCM-Q7");
  await assignShipper("a", "DNAI", { kind: "truck", capacity: 100 });
  const [d] = await rows(`SELECT kind, capacity FROM shippers`);
  assert.deepEqual([d.kind, d.capacity], ["truck", 100]);
  assert.equal((await leg("o1", 2)).carrier_id, null);
  await load("a", 5);
  await assert.rejects(() => assignShipper("a", "HCM-Q7", { capacity: 2 }), is(409));
});
