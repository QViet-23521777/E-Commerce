import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { load, makeDriver, makeParcel, moveTo, openOffer, rows } from "./helpers/dispatch";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { setSellerAddressLookup } from "../lookup/seller";
import { ScanError, applyScan, assignHubStaff, cancelShipmentForOrder, getTrackingForUser, scan } from "../services/shipments";
import { assignShipper, completeDelivery, removeShipper } from "../services/shippers";
import { heldCounts } from "../dispatch/drivers";
import { acceptOffer, createDispatch, tickDispatches } from "../dispatch/engine";
import { handOver, markArrived, markPickedUp, noteTransport, reportParcels, scanMany } from "../dispatch/custody";

const is = (status: number, message?: string) => (e: any) => {
  assert.ok(e instanceof ScanError, String(e?.stack ?? e));
  assert.equal(e.status, status, e.message);
  if (message) assert.equal(e.message, message);
  return true;
};
const STAFF = "staff";
const NEAR = { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" };
const system = { id: "system", role: "system" as const, hubId: null };
const ship = async (o: string) => (await rows(`SELECT * FROM shipments WHERE order_id = '${o}'`))[0];
const leg = async (o: string, seq: number) =>
  (await rows(`SELECT l.* FROM shipment_legs l JOIN shipments s ON s.id = l.shipment_id WHERE s.order_id = '${o}' AND seq = ${seq}`))[0];
const held = async (id: string) => (await heldCounts(getDb(), [id])).get(id) ?? 0;
const logs = async (type: string) => rows(`SELECT * FROM dispatch_log WHERE type = '${type}' ORDER BY id`);
const pushes = async (kind: string) =>
  (await rows(`SELECT payload FROM outbox WHERE payload->>'kind' = '${kind}' ORDER BY id`)).map((r) => r.payload);
/** The parcels, accepted by `driver`. */
const accepted = async (orders: string[], driver: string, staff = STAFF) => {
  const d = await createDispatch(staff, orders, driver);
  await acceptOffer((await openOffer(d.id))!.id, driver);
  return d.id;
};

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
  await resetTables("shipments", "hub_staff", "shippers", "outbox", "dispatch_log", "dispatches");
  await assignHubStaff(STAFF, "HCM-Q7");
});
afterEach(() => {
  delete process.env.REQUIRE_CARRIER;
});

test("last mile: handover needs an accepted shipper and uses that person", async () => {
  await makeParcel("o1", NEAR);
  await makeDriver("a", "HCM-Q7");
  const go = (shipperId?: string) => scan({ orderId: "o1", type: "out_for_delivery", actorId: STAFF, shipperId });
  await assert.rejects(() => go(), is(400, "Hãy giao đơn cho shipper trước"));
  await assert.rejects(() => go("a"), is(400, "Hãy giao đơn cho shipper trước"));
  await accepted(["o1"], "a");
  assert.equal((await ship("o1")).shipper_id, null);
  assert.equal((await go()).status, "out_for_delivery");
  assert.equal((await ship("o1")).shipper_id, "a");
});

test("a shipperId other than the accepted one is 409", async () => {
  await makeParcel("o1", NEAR);
  await makeDriver("a", "HCM-Q7");
  await makeDriver("b", "HCM-Q7");
  await accepted(["o1"], "a");
  await assert.rejects(() => scan({ orderId: "o1", type: "out_for_delivery", actorId: STAFF, shipperId: "b" }), is(409));
  assert.equal((await ship("o1")).status, "at_hub");
});

test("REQUIRE_CARRIER=true blocks road departure and pickup without a carrier; false allows it", async () => {
  await makeParcel("shop");
  await makeParcel("hub", { atHub: "HCM-Q7" });
  const pickup = () => scan({ orderId: "shop", type: "picked_up", actorId: STAFF });
  const depart = () => scan({ orderId: "hub", type: "departed_hub", actorId: STAFF });
  process.env.REQUIRE_CARRIER = "true";
  for (const f of [pickup, depart]) await assert.rejects(f, is(409, "Chưa có người nhận chở kiện này"));
  delete process.env.REQUIRE_CARRIER;
  await pickup();
  await depart();
  assert.equal((await ship("hub")).status, "in_transit");
});

test("air and sea legs leave without a carrier and keep company and ref", async () => {
  process.env.REQUIRE_CARRIER = "true";
  await makeParcel("o1", { atHub: "HCM-SORT" });
  await assignHubStaff("sorter", "HCM-SORT");
  await scan({ orderId: "o1", type: "departed_hub", actorId: "sorter", transport: { company: " Vietnam Airlines ", ref: "VN123" } });
  const l = await leg("o1", (await ship("o1")).current_leg_seq);
  assert.deepEqual([l.mode, l.transport_company, l.transport_ref, l.carrier_id], ["air", "Vietnam Airlines", "VN123", null]);
});

test("noteTransport works until arrival, 409 after, 400 on a road leg, values up to 80 characters", async () => {
  await makeParcel("o1", { atHub: "HCM-SORT" });
  await assignHubStaff("sorter", "HCM-SORT");
  await noteTransport("sorter", "o1", { company: "VietJet" });
  await scan({ orderId: "o1", type: "departed_hub", actorId: "sorter" });
  await noteTransport("sorter", "o1", { ref: "VJ1" });
  const seq = (await ship("o1")).current_leg_seq;
  let l = await leg("o1", seq);
  assert.deepEqual([l.transport_company, l.transport_ref], ["VietJet", "VJ1"]);
  await assert.rejects(() => noteTransport("sorter", "o1", { ref: "x".repeat(81) }), is(400));
  await assert.rejects(() => noteTransport("sorter", "o1", {}), is(400));
  await assert.rejects(() => noteTransport(STAFF, "o1", { ref: "x" }), is(400));
  await assert.rejects(() => noteTransport("sorter", "ghost", { ref: "x" }), is(404));
  await noteTransport("sorter", "o1", { company: "" });
  l = await leg("o1", seq);
  assert.equal(l.transport_company, null);
  await applyScan({ orderId: "o1", type: "arrived_hub", actor: system });
  await assert.rejects(() => noteTransport("sorter", "o1", { ref: "late" }), is(409));
});

test("the buyer's tracking view never contains company, ref or carrier", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("driver-secret", "HCM-Q7");
  await accepted(["o1"], "driver-secret");
  await moveTo("o1", "HCM-SORT");
  await applyScan({ orderId: "o1", type: "departed_hub", actor: system, transport: { company: "HANG-SECRET", ref: "REF-SECRET" } });
  assert.equal((await rows(`SELECT 1 FROM shipment_legs WHERE transport_ref = 'REF-SECRET'`)).length, 1);
  assert.doesNotMatch(JSON.stringify(await getTrackingForUser("o1", "buyer1")), /secret/i);
});

test("driver marks picked up at the shop; a stranger gets 403", async () => {
  await makeParcel("o1");
  await makeDriver("a", "HCM-Q7");
  await makeDriver("b", "HCM-Q7");
  await assert.rejects(() => markPickedUp("o1", "a"), is(403));
  await accepted(["o1"], "a");
  await assert.rejects(() => markPickedUp("o1", "b"), is(403));
  await assert.rejects(() => markPickedUp("ghost", "a"), is(404));
  assert.equal(await markPickedUp("o1", "a"), undefined);
  assert.equal((await ship("o1")).status, "picked_up");
  assert.equal(await held("a"), 1);
});

test("handOver sends a whole load in one call, reports failures per parcel, and emits one hub event", async () => {
  for (const o of ["o1", "o2", "o3"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  const id = await accepted(["o1", "o2", "o3"], "a");
  await assignHubStaff("sorter", "HCM-SORT");
  await rows(`TRUNCATE outbox, dispatch_log`);
  const part = await handOver(STAFF, id, ["o1", "nope"]);
  assert.deepEqual(part.done, ["o1"]);
  assert.equal(part.failed[0].orderId, "nope");
  const rest = await handOver(STAFF, id);
  assert.deepEqual([rest.done, rest.failed], [["o2", "o3"], []]);
  const sent = await pushes("handed_over");
  assert.equal(sent.length, 2);
  assert.ok(sent[1].recipients.includes("sorter"), "the destination hub hears about it");
  assert.equal((await logs("handed_over"))[1].data.count, 2);
  await assert.rejects(() => handOver(STAFF, id), is(409));
  await assert.rejects(() => handOver("sorter", id), is(404));
});

test("every road, air and sea departure and arrival tells both hubs, carrier or not", async () => {
  await assignHubStaff("sorter", "HCM-SORT");
  await assignHubStaff("north", "HN-SORT");
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await rows(`TRUNCATE outbox`);
  const step = async (type: any) => {
    await applyScan({ orderId: "o1", type, actor: system });
    const [p] = (await rows(`SELECT payload FROM outbox WHERE payload->>'type' = 'dispatch.event' ORDER BY id DESC LIMIT 1`)).map((r) => r.payload);
    return [p.kind, ...[...p.recipients].sort()];
  };
  assert.deepEqual(await step("departed_hub"), ["handed_over", "sorter", STAFF]);
  assert.deepEqual(await step("arrived_hub"), ["arrived", "sorter", STAFF]);
  assert.deepEqual(await step("departed_hub"), ["handed_over", "north", "sorter"]);
  assert.deepEqual(await step("arrived_hub"), ["arrived", "north", "sorter"]);
});

test("arrived frees the driver before the hub scans, and the hub can still scan", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  const id = await accepted(["o1"], "a");
  await assert.rejects(() => markArrived("o1", "a"), is(409));
  await handOver(STAFF, id);
  await assert.rejects(() => markArrived("o1", "stranger"), is(403));
  await markArrived("o1", "a");
  await markArrived("o1", "a");
  assert.equal((await logs("arrived")).filter((r) => r.driver_id === "a").length, 1);
  assert.equal(await held("a"), 0);
  assert.equal((await ship("o1")).status, "in_transit");
  await assignHubStaff("sorter", "HCM-SORT");
  await scan({ orderId: "o1", type: "arrived_hub", actorId: "sorter" });
  assert.equal((await ship("o1")).status, "at_hub");
  await markArrived("o1", "a");
  assert.equal((await rows(`SELECT 1 FROM dispatch_items WHERE active`)).length, 0);
});

test("the hub's arrival scan also frees the driver", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  await handOver(STAFF, await accepted(["o1"], "a"));
  assert.equal(await held("a"), 1);
  await applyScan({ orderId: "o1", type: "arrived_hub", actor: system });
  assert.equal(await held("a"), 0);
  assert.ok((await leg("o1", 2)).carrier_done_at);
});

test("failed delivery returns the parcel with no carrier and it can be dispatched again", async () => {
  await makeParcel("o1", NEAR);
  await makeDriver("a", "HCM-Q7");
  await handOver(STAFF, await accepted(["o1"], "a"));
  await completeDelivery("o1", "a", "failed", "Không liên lạc được");
  assert.equal((await ship("o1")).shipper_id, null);
  assert.equal((await leg("o1", 2)).carrier_id, null);
  assert.equal(await held("a"), 0);
  await handOver(STAFF, await accepted(["o1"], "a"));
  await completeDelivery("o1", "a", "delivered");
  assert.equal((await ship("o1")).status, "delivered");
  assert.equal(await held("a"), 0);
});

test("cancelling a created order releases it and tells the driver", async () => {
  await makeDriver("a", "HCM-Q7");
  for (const o of ["offered", "taken"]) await makeParcel(o);
  await accepted(["taken"], "a");
  const open = await createDispatch(STAFF, ["offered"], "a");
  for (const o of ["offered", "taken"]) assert.equal(await cancelShipmentForOrder(o), "cancelled");
  assert.deepEqual((await logs("parcel_released")).map((r) => r.driver_id), ["a", "a"]);
  assert.equal(await held("a"), 0);
  await tickDispatches();
  assert.equal((await rows(`SELECT status FROM dispatches WHERE id = '${open.id}'`))[0].status, "cancelled");
});

test("the simulator takes a parcel out of an open dispatch and needs no carrier", async () => {
  process.env.REQUIRE_CARRIER = "true";
  for (const o of ["o1", "o2"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  const d = await createDispatch(STAFF, ["o1", "o2"]);
  await applyScan({ orderId: "o1", type: "departed_hub", actor: system });
  const v = await acceptOffer((await openOffer(d.id))!.id, "a");
  assert.deepEqual(v.orderIds, ["o2"]);
  assert.equal((await leg("o1", 2)).carrier_id, null);
});

test("removing a driver returns parcels not handed over; parcels on the road between hubs keep the name", async () => {
  for (const o of ["gone", "stay"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeParcel("last", NEAR);
  await makeDriver("a", "HCM-Q7");
  const id = await accepted(["gone", "stay"], "a");
  await handOver(STAFF, id, ["gone"]);
  await handOver(STAFF, await accepted(["last"], "a"));
  await removeShipper("a");
  assert.equal((await leg("gone", 2)).carrier_id, "a");
  assert.equal((await leg("stay", 2)).carrier_id, null);
  assert.equal((await leg("last", 2)).carrier_id, null);
  assert.equal((await ship("last")).shipper_id, null);
  await makeDriver("b", "HCM-Q7");
  await accepted(["stay"], "b");
  // With nobody carrying it, hub staff may close the last mile themselves, as before.
  await scan({ orderId: "last", type: "delivered", actorId: STAFF });
});

test("moving a driver to another hub keeps handed-over work and returns the rest", async () => {
  for (const o of ["gone", "stay"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeParcel("last", NEAR);
  await makeDriver("a", "HCM-Q7");
  await handOver(STAFF, await accepted(["gone", "stay"], "a"), ["gone"]);
  await handOver(STAFF, await accepted(["last"], "a"));
  await assignShipper("a", "DNAI");
  assert.equal(await held("a"), 2);
  assert.equal((await leg("stay", 2)).carrier_id, null);
  await completeDelivery("last", "a", "delivered");
});

test("cancel order and accept offer at the same moment do not deadlock", async () => {
  for (let i = 0; i < 20; i++) {
    await makeParcel(`r${i}`);
    await makeDriver(`d${i}`, "HCM-Q7");
    const d = await createDispatch(STAFF, [`r${i}`], `d${i}`);
    const offer = (await openOffer(d.id))!;
    const [, cancelled] = await Promise.allSettled([acceptOffer(offer.id, `d${i}`), cancelShipmentForOrder(`r${i}`), tickDispatches()]);
    assert.equal(cancelled.status, "fulfilled", String((cancelled as any).reason));
    assert.equal(await held(`d${i}`), 0);
    await tickDispatches();
  }
  assert.equal((await rows(`SELECT 1 FROM dispatch_items WHERE active`)).length, 0);
});

test("a parcel already on the road cannot be dispatched", async () => {
  await makeDriver("a", "HCM-Q7");
  await load("a", 1);
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await applyScan({ orderId: "o1", type: "departed_hub", actor: system });
  await assert.rejects(() => createDispatch(STAFF, ["o1"]), is(400));
});

test("a driver reports a whole truck arrived in one call, with one log line", async () => {
  for (const o of ["o1", "o2", "o3"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  await handOver(STAFF, await accepted(["o1", "o2"], "a"));
  await rows(`TRUNCATE dispatch_log, outbox`);
  const r = await reportParcels("a", "arrived", ["o1", "o2", "o3", "ghost"]);
  assert.deepEqual(r.done, ["o1", "o2"]);
  assert.deepEqual(r.failed.map((f) => f.orderId), ["o3", "ghost"]);
  const [log, ...more] = await logs("arrived");
  assert.deepEqual([more.length, log.driver_id, log.data], [0, "a", { count: 2, reported: true }]);
  assert.equal((await pushes("arrived")).length, 1);
});

test("a driver collects several parcels from shops in one call", async () => {
  for (const o of ["o1", "o2"]) await makeParcel(o);
  await makeDriver("a", "HCM-Q7");
  await accepted(["o1", "o2"], "a");
  assert.deepEqual((await reportParcels("a", "picked_up", ["o1", "o2"])).done, ["o1", "o2"]);
  assert.equal((await ship("o2")).status, "picked_up");
  assert.deepEqual((await logs("handed_over")).map((l) => [l.driver_id, l.data]), [["a", { count: 2 }]]);
});

test("a hub scans many parcels at once, logging once per driver and telling the sending hub", async () => {
  for (const o of ["o1", "o2", "o3"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  await makeDriver("b", "HCM-Q7");
  await handOver(STAFF, await accepted(["o1", "o2"], "a"));
  await handOver(STAFF, await accepted(["o3"], "b"));
  await assignHubStaff("sorter", "HCM-SORT");
  await rows(`TRUNCATE dispatch_log, outbox`);
  const r = await scanMany("sorter", "arrived_hub", ["o1", "o2", "o3", "ghost"]);
  assert.deepEqual([r.done, r.failed.length], [["o1", "o2", "o3"], 1]);
  assert.deepEqual((await logs("arrived")).map((l) => [l.driver_id, l.data.count ?? l.data.orderId]).sort(), [["a", 2], ["b", "o3"]]);
  assert.ok((await pushes("arrived"))[0].recipients.includes(STAFF));
  const out = await scanMany("sorter", "departed_hub", ["o1", "o2"], { company: "VNA", ref: "VN1" });
  assert.equal(out.done.length, 2);
  assert.equal((await rows(`SELECT 1 FROM shipment_legs WHERE transport_ref = 'VN1'`)).length, 2);
  await assert.rejects(() => scanMany("stranger", "arrived_hub", ["o1"]), is(403));
});
