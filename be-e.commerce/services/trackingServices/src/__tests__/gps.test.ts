import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { setupTestDb, resetTables, teardownTestDb } from "./helpers/db";
import { giveTo } from "./helpers/dispatch";
import { setSellerAddressLookup } from "../lookup/seller";
import {
  OrderProcessing,
  ScanError,
  assignHubStaff,
  createShipmentForOrder,
  getTrackingForUser,
  listHubShipments,
  scan,
  setNow,
  setOnDelivered,
} from "../services/shipments";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { acceptLocation, clearLastPoint, sweepOldLocations } from "../gps/location";
import { startTrip } from "../services/trip";
import { assignShipper, completeDelivery, listShipperJobs, removeShipper } from "../services/shippers";

const T0 = new Date("2026-12-08T10:00:00Z").getTime();
let clock = T0;
const at = (sec: number) => new Date(T0 + sec * 1000);
const tick = (sec: number) => {
  clock = T0 + sec * 1000;
};

let store: MemoryGpsStore;
const STAFF = "staff1";
const SHIPPER = "ship1";
// Near HN-CG (21.0333, 105.79); 0.0005° of latitude is about 55 m.
const P = { lat: 21.03, lng: 105.8, accuracy: 5 };
const near = (i: number) => ({ lat: P.lat + i * 0.0005, lng: P.lng });

const order = (orderId: string): OrderProcessing => ({
  eventId: `ev-${orderId}`,
  type: "order.processing",
  orderId,
  buyerId: "buyer1",
  sellerIds: ["seller1"],
  shipping: { fullName: "A", phone: "0900000000", line1: "1 Cầu Giấy", city: "Hà Nội", lat: 21.04, lng: 105.81 },
  occurredAt: new Date().toISOString(),
});

const JOURNEY: [string, any][] = [
  ["HCM-Q7", "picked_up"],
  ["HCM-Q7", "arrived_hub"],
  ["HCM-Q7", "departed_hub"],
  ["HCM-SORT", "arrived_hub"],
  ["HCM-SORT", "departed_hub"],
  ["HN-SORT", "arrived_hub"],
  ["HN-SORT", "departed_hub"],
  ["HN-CG", "arrived_hub"],
];

const rows = async (q: string) => (await getDb().execute(sql.raw(q))).rows as any[];
const is = (status: number, message?: string) => (e: any) =>
  e instanceof ScanError && e.status === status && (message === undefined || e.message === message);

/** Walks o1 to at_hub HN-CG, then out_for_delivery with SHIPPER. */
const outForDelivery = async (orderId = "o1") => {
  await createShipmentForOrder(order(orderId));
  for (const [hub, type] of JOURNEY) {
    await assignHubStaff(STAFF, hub);
    await scan({ orderId, type, actorId: STAFF });
  }
  await assignShipper(SHIPPER, "HN-CG");
  await assignHubStaff(STAFF, "HN-CG");
  await giveTo(SHIPPER, [orderId], STAFF, "HN-CG");
  await scan({ orderId, type: "out_for_delivery", actorId: STAFF });
  await startTrip(SHIPPER);
};

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
});
after(async () => {
  setNow(null);
  setSellerAddressLookup(null);
  await teardownTestDb();
});
beforeEach(async () => {
  setSellerAddressLookup(async () => "Quận 7, TP. Hồ Chí Minh");
  clock = T0;
  setNow(() => new Date(clock));
  store = new MemoryGpsStore();
  setGpsStore(store);
  await resetTables("shipments", "hub_staff", "shippers", "shipper_locations", "outbox");
});
afterEach(() => {
  setOnDelivered(null);
});

test("the assigned shipper's point is stored, published with buyer and seller ids, and shows as lastLocation", async () => {
  await outForDelivery();
  tick(5);
  assert.equal(await acceptLocation("o1", SHIPPER, P), "accepted");
  const point = { lat: P.lat, lng: P.lng, at: at(5).toISOString() };
  assert.deepEqual(await store.getLast("o1"), { ...point, accuracy: 5 });
  assert.deepEqual(store.published, [
    { channel: "gps:o1", msg: { orderId: "o1", buyerId: "buyer1", sellerIds: ["seller1"], ...point } },
  ]);
  assert.deepEqual((await getTrackingForUser("o1", "buyer1"))!.lastLocation, point);
  assert.deepEqual((await getTrackingForUser("o1", "seller1"))!.lastLocation, point);
  await assignHubStaff("otherStaff", "HCM-Q7");
  const staffView = (await getTrackingForUser("o1", "otherStaff"))!;
  assert.equal(staffView.status, "out_for_delivery");
  assert.equal(staffView.lastLocation, null);
});

test("another shipper gets 403 and nothing is published", async () => {
  await outForDelivery();
  await assignShipper("ship2", "HN-CG");
  for (const who of ["ship2", "stranger"]) {
    await assert.rejects(() => acceptLocation("o1", who, P), is(403, "Bạn không được giao đơn này"));
  }
  assert.equal(store.published.length, 0);
  assert.equal(await store.getLast("o1"), null);
  assert.equal((await rows(`SELECT 1 FROM shipper_locations`)).length, 0);
});

test("a point before out_for_delivery or after delivered is 409", async () => {
  await createShipmentForOrder(order("o2"));
  await assignShipper(SHIPPER, "HN-CG");
  await getDb().execute(sql`UPDATE shipments SET shipper_id = ${SHIPPER} WHERE order_id = 'o2'`);
  await assert.rejects(() => acceptLocation("o2", SHIPPER, P), is(409));
  await outForDelivery();
  await completeDelivery("o1", SHIPPER, "delivered");
  tick(60);
  await assert.rejects(() => acceptLocation("o1", SHIPPER, P), is(409));
  await assert.rejects(() => acceptLocation("nope", SHIPPER, P), is(404));
  assert.equal(store.published.length, 0);
});

test("a point 2 s after the last is ignored", async () => {
  await outForDelivery();
  assert.equal(await acceptLocation("o1", SHIPPER, near(0)), "accepted");
  tick(2);
  assert.equal(await acceptLocation("o1", SHIPPER, near(1)), "ignored");
  assert.equal(store.published.length, 1);
  assert.equal((await store.getLast("o1"))!.lat, near(0).lat);
  tick(3);
  assert.equal(await acceptLocation("o1", SHIPPER, near(1)), "accepted");
  assert.equal(store.published.length, 2);
});

test("a jump of 10 km in 10 s is 422", async () => {
  await outForDelivery();
  assert.equal(await acceptLocation("o1", SHIPPER, P), "accepted");
  tick(10);
  // 0.09° of latitude ≈ 10 km.
  await assert.rejects(
    () => acceptLocation("o1", SHIPPER, { lat: P.lat + 0.09, lng: P.lng }),
    is(422, "Vị trí không hợp lệ"),
  );
  assert.equal(store.published.length, 1);
  assert.equal((await store.getLast("o1"))!.lat, P.lat);
});

test("lat 200 is 400", async () => {
  await outForDelivery();
  for (const bad of [
    { lat: 200, lng: P.lng },
    { lat: P.lat, lng: 181 },
    { lat: Number.NaN, lng: P.lng },
    { lat: "21" as any, lng: P.lng },
    { lat: P.lat, lng: P.lng, accuracy: -1 },
  ]) {
    await assert.rejects(() => acceptLocation("o1", SHIPPER, bad), is(400));
  }
  assert.equal(store.published.length, 0);
});

test("two points 10 s apart persist one row; a point 31 s later persists a second", async () => {
  await outForDelivery();
  assert.equal(await acceptLocation("o1", SHIPPER, near(0)), "accepted");
  tick(10);
  assert.equal(await acceptLocation("o1", SHIPPER, near(1)), "accepted");
  assert.equal((await rows(`SELECT 1 FROM shipper_locations`)).length, 1);
  tick(31);
  assert.equal(await acceptLocation("o1", SHIPPER, near(2)), "accepted");
  const saved = await rows(`SELECT shipper_id, lat, accuracy_m, recorded_at FROM shipper_locations ORDER BY id`);
  assert.equal(saved.length, 2);
  assert.equal(saved[0].shipper_id, SHIPPER);
  assert.equal(saved[0].lat, near(0).lat);
  assert.equal(new Date(saved[1].recorded_at).getTime(), at(31).getTime());
  assert.equal(store.published.length, 3);
});

test("delivered clears the last point", async () => {
  setOnDelivered(clearLastPoint);
  await outForDelivery();
  assert.equal(await acceptLocation("o1", SHIPPER, P), "accepted");
  assert.ok(await store.getLast("o1"));
  await completeDelivery("o1", SHIPPER, "delivered");
  assert.equal(await store.getLast("o1"), null);
  assert.equal((await getTrackingForUser("o1", "buyer1"))!.lastLocation, null);
});

test("sweepOldLocations deletes rows older than 30 days only", async () => {
  await outForDelivery();
  const day = 86_400_000;
  for (const age of [31 * day, 30 * day + 1000, 29 * day, 0]) {
    await getDb().execute(sql`INSERT INTO shipper_locations (shipment_id, shipper_id, lat, lng, recorded_at)
      SELECT id, ${SHIPPER}, 1, 1, ${new Date(T0 - age).toISOString()}::timestamptz FROM shipments`);
  }
  assert.equal(await sweepOldLocations(), 2);
  assert.equal((await rows(`SELECT 1 FROM shipper_locations`)).length, 2);
});

test("completeDelivery delivered moves the shipment to delivered with actor_role shipper", async () => {
  await outForDelivery();
  await assert.rejects(() => completeDelivery("o1", "ship2", "delivered"), is(403));
  const v = await completeDelivery("o1", SHIPPER, "delivered", "Đã giao tận tay");
  assert.equal(v.status, "delivered");
  const [ev] = await rows(`SELECT e.type, e.actor_id, e.actor_role, e.note, h.code FROM tracking_events e
    JOIN hubs h ON h.id = e.hub_id ORDER BY e.occurred_at DESC, e.id DESC LIMIT 1`);
  assert.deepEqual(
    [ev.type, ev.actor_id, ev.actor_role, ev.note, ev.code],
    ["delivered", SHIPPER, "shipper", "Đã giao tận tay", "HN-CG"],
  );
});

test("completeDelivery failed sends it back to at_hub and the job disappears from listShipperJobs", async () => {
  assert.equal(await listShipperJobs(SHIPPER), null);
  await outForDelivery();
  const before = (await listShipperJobs(SHIPPER))!;
  assert.deepEqual(before.hub, { code: "HN-CG", name: "Kho Cầu Giấy", lat: 21.0333, lng: 105.79 });
  assert.equal(before.jobs[0].recipientName, order("o1").shipping.fullName);
  assert.equal(before.jobs.length, 1);
  assert.equal(before.jobs[0].orderId, "o1");
  assert.equal(before.jobs[0].status, "out_for_delivery");
  assert.equal(before.jobs[0].destAddress, "1 Cầu Giấy, Hà Nội");
  assert.deepEqual(before.jobs[0].dest, { lat: 21.04, lng: 105.81 });
  assert.ok(before.jobs[0].eta);
  const v = await completeDelivery("o1", SHIPPER, "failed", "Không liên lạc được");
  assert.equal(v.status, "at_hub");
  assert.deepEqual((await listShipperJobs(SHIPPER))!.jobs, []);
  const [ev] = await rows(`SELECT type, actor_role FROM tracking_events ORDER BY occurred_at DESC, id DESC LIMIT 1`);
  assert.deepEqual([ev.type, ev.actor_role], ["failed_attempt", "shipper"]);
});

test("a Redis outage is 503 on intake and lastLocation null on view", async () => {
  await outForDelivery();
  assert.equal(await acceptLocation("o1", SHIPPER, P), "accepted");
  store.failing = true;
  tick(10);
  await assert.rejects(() => acceptLocation("o1", SHIPPER, near(1)), is(503, "Không cập nhật được vị trí, thử lại sau"));
  const view = (await getTrackingForUser("o1", "buyer1"))!;
  assert.equal(view.status, "out_for_delivery");
  assert.equal(view.lastLocation, null);
});

test("simulated points skip ownership, the 3 s rule and the speed check", async () => {
  await outForDelivery();
  assert.equal(await acceptLocation("o1", "sim", P, { simulated: true }), "accepted");
  tick(1);
  assert.equal(await acceptLocation("o1", "sim", { lat: P.lat + 0.09, lng: P.lng }, { simulated: true }), "accepted");
  assert.equal(store.published.length, 2);
  await assert.rejects(() => acceptLocation("o1", "sim", { lat: 200, lng: 0 }, { simulated: true }), is(400));
});

test("a removed shipper loses GPS and delivery rights, and the parcel is released to hub staff", async () => {
  await outForDelivery();
  await assignShipper("ship2", "HN-CG");
  await removeShipper(SHIPPER);
  await assert.rejects(() => acceptLocation("o1", SHIPPER, P), is(403));
  await assert.rejects(() => completeDelivery("o1", SHIPPER, "delivered"), is(403));
  await assert.rejects(() => acceptLocation("o1", "ship2", P), is(403, "Bạn không được giao đơn này"));
  assert.equal((await rows(`SELECT shipper_id FROM shipments WHERE order_id = 'o1'`))[0].shipper_id, null);
  assert.deepEqual((await listHubShipments(STAFF))!.shipments[0].nextActions, ["delivered", "failed_attempt"]);
  assert.equal(await acceptLocation("o1", "sim", P, { simulated: true }), "accepted");
  assert.equal(store.published.length, 1);
});

test("a shipper removed after a failed attempt does not keep the parcel", async () => {
  await outForDelivery();
  await completeDelivery("o1", SHIPPER, "failed", "Không liên lạc được");
  assert.equal((await rows(`SELECT shipper_id FROM shipments`))[0].shipper_id, null);
  await removeShipper(SHIPPER);
  assert.equal((await rows(`SELECT shipper_id FROM shipments`))[0].shipper_id, null);
  await assertScanFails();
});

test("re-dispatch is refused until another shipper accepts", async () => {
  await outForDelivery();
  await completeDelivery("o1", SHIPPER, "failed");
  await getDb().execute(sql`DELETE FROM shippers WHERE user_id = ${SHIPPER}`);
  await assertScanFails();
  await giveTo("ship2", ["o1"], STAFF, "HN-CG");
  const v = await scan({ orderId: "o1", type: "out_for_delivery", actorId: STAFF, shipperId: "ship2" });
  assert.equal(v.status, "out_for_delivery");
});

const assertScanFails = () =>
  assert.rejects(
    () => scan({ orderId: "o1", type: "out_for_delivery", actorId: STAFF }),
    is(400, "Hãy giao đơn cho shipper trước"),
  );

test("a shipments row naming a user without a shippers row is 403 'không còn là shipper'", async () => {
  await outForDelivery();
  await getDb().execute(sql`DELETE FROM shippers WHERE user_id = ${SHIPPER}`);
  await assert.rejects(() => acceptLocation("o1", SHIPPER, P), is(403, "Bạn không còn là shipper của kho"));
  await assert.rejects(() => completeDelivery("o1", SHIPPER, "delivered"), is(403, "Bạn không còn là shipper của kho"));
});
