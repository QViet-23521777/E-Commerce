import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { load, makeDriver, makeParcel, openOffer, place, rows, unload } from "./helpers/dispatch";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { setSellerAddressLookup } from "../lookup/seller";
import { ScanError, assignHubStaff, setNow } from "../services/shipments";
import { assignShipper, removeShipper } from "../services/shippers";
import { setDuty } from "../dispatch/drivers";
import { acceptOffer, cancelDispatch, createDispatch, declineOffer, retryDispatch, tickDispatches } from "../dispatch/engine";

const is = (status: number, message?: string | RegExp) => (e: any) => {
  assert.ok(e instanceof ScanError, String(e?.stack ?? e));
  assert.equal(e.status, status, e.message);
  if (message instanceof RegExp) assert.match(e.message, message);
  else if (message) assert.equal(e.message, message);
  return true;
};
const STAFF = "staff";
let store: MemoryGpsStore;
let clock = 0;
const pass = (sec: number) => {
  clock += sec * 1000;
};
const carriers = async () =>
  (await rows(`SELECT s.order_id o, l.carrier_id c FROM shipment_legs l JOIN shipments s ON s.id = l.shipment_id
    WHERE l.carrier_id IS NOT NULL AND s.order_id NOT LIKE 'load-%' ORDER BY 1`)).map((r) => `${r.o}:${r.c}`);
const status = async (id: string) => (await rows(`SELECT status FROM dispatches WHERE id = '${id}'`))[0].status;
const gone = "Đơn này đã chuyển cho người khác";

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
  store = new MemoryGpsStore();
  setGpsStore(store);
  clock = Date.parse("2026-12-16T10:00:00Z");
  setNow(() => new Date(clock));
  await resetTables("shipments", "hub_staff", "shippers", "outbox", "dispatch_log", "dispatches");
  await assignHubStaff(STAFF, "HCM-Q7");
});
afterEach(() => setNow(null));

test("nobody answers: free 5 min each, then busy 2 min nearest first, at most 10, then waiting", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("free2", "HCM-Q7", { km: 5 });
  await makeDriver("free1", "HCM-Q7", { km: 1 });
  for (let i = 1; i <= 12; i++) await makeDriver(`busy${String(i).padStart(2, "0")}`, "HCM-Q7", { km: i, busy: 5 });
  const d = await createDispatch(STAFF, ["o1"]);
  assert.equal(d.status, "offering");
  const asked: string[] = [];
  for (let i = 0; i < 30; i++) {
    const o = await openOffer(d.id);
    if (!o) break;
    const sec = (new Date(o.expires_at).getTime() - new Date(o.created_at).getTime()) / 1000;
    asked.push(`${o.driver_id}/${sec}`);
    if (asked.length === 4) await place("busy12", "HCM-Q7", 0.1);
    pass(sec - 1);
    await tickDispatches();
    assert.equal((await openOffer(d.id))?.id, o.id, "still open one second before the deadline");
    pass(1);
    await tickDispatches();
  }
  const b = (n: string) => `busy${n}/120`;
  assert.deepEqual(asked, ["free1/300", "free2/300", b("01"), b("02"), b("12"), b("03"), b("04"), b("05"), b("06"), b("07"), b("08"), b("09")]);
  assert.equal(await status(d.id), "waiting");
  await tickDispatches();
  assert.equal((await rows(`SELECT 1 FROM dispatch_log WHERE type = 'dispatch_waiting'`)).length, 1);
});

test("waiting: the first person to become free is offered within one tick", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7", { busy: 5 });
  const d = await createDispatch(STAFF, ["o1"]);
  pass(120);
  await tickDispatches();
  assert.equal(await status(d.id), "waiting");
  await unload("a");
  await tickDispatches();
  const o = (await openOffer(d.id))!;
  assert.deepEqual([o.driver_id, o.was_busy], ["a", false]);
  assert.equal(await status(d.id), "offering");
});

test("accept records the carrier on every leg, load_base, log and status in one go", async () => {
  for (const o of ["o1", "o2"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  const d = await createDispatch(STAFF, ["o1", "o2"]);
  const v = await acceptOffer((await openOffer(d.id))!.id, "a");
  assert.deepEqual([v.status, v.driverId, v.orderIds], ["accepted", "a", ["o1", "o2"]]);
  assert.deepEqual(await carriers(), ["o1:a", "o2:a"]);
  assert.equal((await rows(`SELECT load_base FROM shippers`))[0].load_base, 2);
  assert.equal((await rows(`SELECT shipper_id FROM shipments WHERE shipper_id IS NOT NULL`)).length, 0);
  assert.deepEqual((await rows(`SELECT type FROM dispatch_log WHERE type LIKE 'offer%' ORDER BY id`)).map((r) => r.type), ["offer_sent", "offer_accepted"]);
});

test("accepting twice returns the same result; a driver whose offer moved on gets 409", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7", { km: 1 });
  await makeDriver("b", "HCM-Q7", { km: 2 });
  const d = await createDispatch(STAFF, ["o1"]);
  const first = (await openOffer(d.id))!;
  await declineOffer(first.id, "a");
  const second = (await openOffer(d.id))!;
  assert.equal(second.driver_id, "b");
  await assert.rejects(() => acceptOffer(first.id, "a"), is(409, gone));
  await assert.rejects(() => acceptOffer(second.id, "a"), is(409, gone));
  const [x, y] = await Promise.all([acceptOffer(second.id, "b"), acceptOffer(second.id, "b")]);
  assert.deepEqual(x, y);
  assert.equal((await rows(`SELECT 1 FROM dispatch_log WHERE type = 'offer_accepted'`)).length, 1);
});

test("accept at expiry time is refused", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  const o = (await openOffer((await createDispatch(STAFF, ["o1"])).id))!;
  pass(300);
  await assert.rejects(() => acceptOffer(o.id, "a"), is(409, gone));
  assert.deepEqual(await carriers(), []);
});

test("accept and tick running together never leave two carriers", async () => {
  await makeDriver("a", "HCM-Q7", { km: 1 });
  await makeDriver("b", "HCM-Q7", { km: 2 });
  for (let i = 0; i < 20; i++) {
    await makeParcel(`r${i}`, { atHub: "HCM-Q7" });
    const d = await createDispatch(STAFF, [`r${i}`]);
    const o = (await openOffer(d.id))!;
    pass(i % 2 ? 299 : 300);
    const [a] = await Promise.allSettled([acceptOffer(o.id, o.driver_id), tickDispatches(), tickDispatches()]);
    // A pass that found the dispatch locked leaves it for the next one, a second later.
    await tickDispatches();
    const open = await openOffer(d.id);
    if (a.status === "fulfilled") assert.equal(open, undefined);
    else await acceptOffer(open!.id, open!.driver_id);
    assert.equal((await rows(`SELECT 1 FROM dispatch_offers WHERE dispatch_id = '${d.id}' AND status = 'accepted'`)).length, 1);
    await unload("a");
    await unload("b");
  }
});

test("after filling up at hub A, the driver is skipped by hub B", async () => {
  await assignHubStaff("staffD", "DNAI");
  for (const o of ["q1", "q2"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeParcel("d1", { shop: "DNAI", atHub: "DNAI" });
  await makeDriver("truck", "HCM-Q7", { kind: "truck", capacity: 2 });
  await makeDriver("local", "DNAI");
  await acceptOffer((await openOffer((await createDispatch(STAFF, ["q1", "q2"])).id))!.id, "truck");
  const d = await createDispatch("staffD", ["d1"]);
  await declineOffer((await openOffer(d.id))!.id, "local");
  assert.equal(await openOffer(d.id), undefined);
  assert.equal(await status(d.id), "waiting");
});

test("one driver carries parcels from two hubs to the same destination", async () => {
  await assignHubStaff("staffD", "DNAI");
  await makeParcel("q1", { atHub: "HCM-Q7" });
  await makeParcel("d1", { shop: "DNAI", atHub: "DNAI" });
  await makeDriver("truck", "HCM-Q7", { kind: "truck", capacity: 300 });
  await acceptOffer((await openOffer((await createDispatch(STAFF, ["q1"])).id))!.id, "truck");
  const o = (await openOffer((await createDispatch("staffD", ["d1"])).id))!;
  assert.deepEqual([o.driver_id, o.was_busy], ["truck", true]);
  await acceptOffer(o.id, "truck");
  assert.deepEqual(await carriers(), ["d1:truck", "q1:truck"]);
  assert.equal((await rows(`SELECT load_base FROM shippers`))[0].load_base, 2);
});

test("capacity cut between offer and accept: 409, and the next person is offered", async () => {
  for (const o of ["o1", "o2"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7", { km: 1 });
  await makeDriver("b", "HCM-Q7", { km: 2 });
  const d = await createDispatch(STAFF, ["o1", "o2"]);
  const o = (await openOffer(d.id))!;
  await assignShipper("a", "HCM-Q7", { capacity: 1 });
  await assert.rejects(() => acceptOffer(o.id, "a"), is(409, "Bạn không còn đủ chỗ cho đơn này"));
  assert.equal((await openOffer(d.id))!.driver_id, "b");
});

test("duty off closes the open offer, moves on, and a late accept is 409", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7", { km: 1 });
  await makeDriver("b", "HCM-Q7", { km: 2 });
  const d = await createDispatch(STAFF, ["o1"]);
  const o = (await openOffer(d.id))!;
  await setDuty("a", false);
  await tickDispatches();
  assert.equal((await openOffer(d.id))!.driver_id, "b");
  await assert.rejects(() => acceptOffer(o.id, "a"), is(409, gone));
});

test("removing a driver while they accept never deadlocks or leaves a half-made load", async () => {
  for (let i = 0; i < 20; i++) {
    await makeParcel(`r${i}`, { atHub: "HCM-Q7" });
    await makeDriver(`d${i}`, "HCM-Q7");
    const d = await createDispatch(STAFF, [`r${i}`]);
    const o = (await openOffer(d.id))!;
    const [, removed] = await Promise.allSettled([acceptOffer(o.id, `d${i}`), removeShipper(`d${i}`)]);
    assert.equal(removed.status, "fulfilled", String((removed as any).reason));
    assert.equal(await openOffer(d.id), undefined);
    await rows(`DELETE FROM shipments`);
    await tickDispatches();
  }
});

test("decline moves on at once and never asks that person again in this round", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7", { km: 1 });
  await makeDriver("b", "HCM-Q7", { km: 2 });
  const d = await createDispatch(STAFF, ["o1"]);
  const o = (await openOffer(d.id))!;
  await declineOffer(o.id, "a");
  await declineOffer(o.id, "a");
  assert.equal((await openOffer(d.id))!.driver_id, "b");
  await declineOffer((await openOffer(d.id))!.id, "b");
  pass(3600);
  await tickDispatches();
  assert.equal(await openOffer(d.id), undefined);
});

test("two dispatches never open two offers for one driver", async () => {
  for (const o of ["o1", "o2"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  const [x, y] = await Promise.all([createDispatch(STAFF, ["o1"]), createDispatch(STAFF, ["o2"])]);
  await tickDispatches();
  assert.equal((await rows(`SELECT 1 FROM dispatch_offers WHERE status = 'open'`)).length, 1);
  const open = (await openOffer(x.id)) ?? (await openOffer(y.id));
  await acceptOffer(open!.id, "a");
  await tickDispatches();
  assert.equal((await rows(`SELECT 1 FROM dispatch_offers WHERE status = 'open'`)).length, 1);
});

test("create: 409 names the parcel already in a dispatch; only one dispatch exists", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  const r = await Promise.allSettled([createDispatch(STAFF, ["o1"]), createDispatch(STAFF, ["o1"])]);
  const lost = r.filter((x) => x.status === "rejected") as PromiseRejectedResult[];
  assert.equal(lost.length, 1);
  is(409, "Đơn o1 đang được giao cho người khác")(lost[0].reason);
  assert.equal((await rows(`SELECT 1 FROM dispatches`)).length, 1);
});

test("create: 400 for mixed next legs, air legs, another hub's parcel, duplicates, empty list", async () => {
  await makeDriver("a", "HCM-Q7");
  await makeParcel("north", { atHub: "HCM-Q7" });
  await makeParcel("near", { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" });
  await makeParcel("away", { shop: "DNAI", atHub: "DNAI" });
  await makeParcel("air", { atHub: "HCM-SORT" });
  await assert.rejects(() => createDispatch(STAFF, ["north", "near"]), is(400, "Các kiện phải cùng điểm đến kế tiếp"));
  await assert.rejects(() => createDispatch(STAFF, ["away"]), is(400, /away/));
  await assert.rejects(() => createDispatch(STAFF, ["north", "north"]), is(400));
  await assert.rejects(() => createDispatch(STAFF, []), is(400));
  await assert.rejects(() => createDispatch(STAFF, ["ghost"]), is(404, /ghost/));
  await assert.rejects(() => createDispatch("stranger", ["north"]), is(403));
  await assignHubStaff("sorter", "HCM-SORT");
  await assert.rejects(() => createDispatch("sorter", ["air"]), is(400, /máy bay/));
});

test("create: 409 when nobody could ever carry it", async () => {
  for (const o of ["o1", "o2"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeParcel("near", { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" });
  await assert.rejects(() => createDispatch(STAFF, ["o1"]), is(409, "Kho chưa có người chở, hãy nhờ admin thêm"));
  await makeDriver("truck", "HCM-Q7", { kind: "truck", capacity: 1 });
  await assert.rejects(() => createDispatch(STAFF, ["o1", "o2"]), is(409, "Không ai chở đủ 2 kiện, hãy chia nhỏ"));
  await assert.rejects(() => createDispatch(STAFF, ["near"]), is(409, "Kho chưa có shipper giao tới khách, hãy nhờ admin thêm"));
  assert.equal((await rows(`SELECT 1 FROM dispatches`)).length, 0);
});

test("create: 400 when the named driver is off duty, not allowed on this leg, or without room", async () => {
  await makeParcel("near", { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" });
  await makeDriver("ok", "HCM-Q7");
  await makeDriver("off", "HCM-Q7", { onDuty: false });
  await makeDriver("truck", "HCM-Q7", { kind: "truck" });
  await makeDriver("full", "HCM-Q7", { capacity: 2, busy: 2 });
  await makeDriver("away", "DNAI");
  for (const id of ["off", "truck", "full", "away", "ghost"]) {
    await assert.rejects(() => createDispatch(STAFF, ["near"], id), is(400), id);
  }
});

test("a named busy driver is asked first, with two minutes", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("free", "HCM-Q7", { km: 0 });
  await makeDriver("named", "HCM-Q7", { busy: 3 });
  const d = await createDispatch(STAFF, ["o1"], "named");
  const o = (await openOffer(d.id))!;
  assert.deepEqual([o.driver_id, o.was_busy], ["named", true]);
  await declineOffer(o.id, "named");
  assert.equal((await openOffer(d.id))!.driver_id, "free");
});

test("a parcel still at the shop is dispatched as a pickup", async () => {
  await makeParcel("o1");
  await makeDriver("a", "HCM-Q7");
  const d = await createDispatch(STAFF, ["o1"]);
  assert.equal(d.legKind, "pickup");
  await acceptOffer((await openOffer(d.id))!.id, "a");
  assert.deepEqual(await carriers(), ["o1:a"]);
});

test("cancel before handover frees the parcels and the driver", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  const open = await createDispatch(STAFF, ["o1"]);
  await cancelDispatch(STAFF, open.id);
  assert.equal(await openOffer(open.id), undefined);
  const again = await createDispatch(STAFF, ["o1"]);
  await acceptOffer((await openOffer(again.id))!.id, "a");
  await cancelDispatch(STAFF, again.id);
  assert.deepEqual(await carriers(), []);
  assert.equal(await status(again.id), "cancelled");
  assert.equal((await rows(`SELECT load_base FROM shippers`))[0].load_base, 0);
  await createDispatch(STAFF, ["o1"]);
});

test("cancel after part of the load left frees only the rest; 409 when nothing is left to free", async () => {
  for (const o of ["o1", "o2", "o3"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  const d = await createDispatch(STAFF, ["o1", "o2", "o3"]);
  await acceptOffer((await openOffer(d.id))!.id, "a");
  await rows(`UPDATE shipment_legs SET status = 'in_transit' WHERE carrier_id = 'a' AND shipment_id = (SELECT id FROM shipments WHERE order_id = 'o1')`);
  await cancelDispatch(STAFF, d.id);
  assert.deepEqual(await carriers(), ["o1:a"]);
  assert.equal(await status(d.id), "accepted");
  await assert.rejects(() => cancelDispatch(STAFF, d.id), is(409, "Hàng đã bàn giao, không huỷ được"));
});

test("cancel and retry by another hub's staff is 404; retry on an accepted dispatch is 409", async () => {
  await assignHubStaff("staffD", "DNAI");
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  const d = await createDispatch(STAFF, ["o1"]);
  await assert.rejects(() => cancelDispatch("staffD", d.id), is(404));
  await assert.rejects(() => retryDispatch("staffD", d.id), is(404));
  await acceptOffer((await openOffer(d.id))!.id, "a");
  await assert.rejects(() => retryDispatch(STAFF, d.id), is(409));
});

test("retry starts a new round: declined people and the count of 10 reset", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  for (let i = 10; i < 21; i++) await makeDriver(`b${i}`, "HCM-Q7", { km: i, busy: 5 });
  const d = await createDispatch(STAFF, ["o1"]);
  for (let i = 10; i < 20; i++) await declineOffer((await openOffer(d.id))!.id, `b${i}`);
  assert.equal(await openOffer(d.id), undefined);
  await retryDispatch(STAFF, d.id);
  assert.equal((await openOffer(d.id))!.driver_id, "b10");
});

test("expired offers are moved on after a restart", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7", { km: 1 });
  await makeDriver("b", "HCM-Q7", { km: 2 });
  const d = await createDispatch(STAFF, ["o1"]);
  pass(86_400);
  await tickDispatches();
  const o = (await openOffer(d.id))!;
  assert.equal(o.driver_id, "b");
  assert.equal(new Date(o.expires_at).getTime(), clock + 300_000);
});

test("Redis down: offers still go out", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  store.failing = true;
  assert.equal((await openOffer((await createDispatch(STAFF, ["o1"])).id))!.driver_id, "a");
});

test("a sample driver accepts by itself after 10 s", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7", { autoAccept: true });
  const d = await createDispatch(STAFF, ["o1"]);
  pass(9);
  await tickDispatches();
  assert.equal(await status(d.id), "offering");
  pass(1);
  await tickDispatches();
  assert.equal(await status(d.id), "accepted");
  assert.deepEqual(await carriers(), ["o1:a"]);
});

test("a dispatch whose parcels were all released is closed by the tick", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  const d = await createDispatch(STAFF, ["o1"]);
  const o = (await openOffer(d.id))!;
  await rows(`UPDATE dispatch_items SET active = false`);
  await assert.rejects(() => acceptOffer(o.id, "a"), is(409));
  await tickDispatches();
  assert.equal(await status(d.id), "cancelled");
  assert.equal(await openOffer(d.id), undefined);
});

test("a full load from elsewhere still counts against capacity", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7", { capacity: 5 });
  await load("a", 5);
  const d = await createDispatch(STAFF, ["o1"]);
  assert.equal(d.status, "waiting");
});
