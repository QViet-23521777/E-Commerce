import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { setupTestDb, resetTables, teardownTestDb } from "./helpers/db";
import { setSellerAddressLookup } from "../lookup/seller";
import {
  OrderProcessing,
  ScanError,
  assignHubStaff,
  createShipmentForOrder,
  getTrackingForUser,
  scan,
  setNow,
} from "../services/shipments";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { isSimulating, pointsAlong, startSimulation } from "../sim/runner";

let store: MemoryGpsStore;
const order = (orderId: string, city = "Hà Nội", lat: number | null = 21.04, lng: number | null = 105.81): OrderProcessing => ({
  eventId: `ev-${orderId}`,
  type: "order.processing",
  orderId,
  buyerId: "buyer1",
  sellerIds: ["seller1"],
  shipping: { fullName: "A", phone: "0900000000", line1: "1 Cầu Giấy", city, lat, lng },
  occurredAt: new Date().toISOString(),
});
const rows = async (q: string) => (await getDb().execute(sql.raw(q))).rows as any[];
const is = (status: number) => (e: any) => e instanceof ScanError && e.status === status;
const settle = async (orderId: string) => {
  for (let i = 0; i < 500 && isSimulating(orderId); i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(isSimulating(orderId), false, "runner should have ended");
};
const instant = async () => {};
const scansOf = async (orderId: string) =>
  (await rows(`SELECT e.type FROM tracking_events e JOIN shipments s ON s.id = e.shipment_id WHERE s.order_id = '${orderId}' ORDER BY e.id`)).map((r) => r.type);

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
  setNow(null);
  store = new MemoryGpsStore();
  setGpsStore(store);
  await resetTables("shipments", "hub_staff", "shippers", "shipper_locations", "outbox");
});

test("pointsAlong spreads n points to the end of the path", () => {
  const pts = pointsAlong([{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, { lat: 0, lng: 2 }], 4);
  assert.equal(pts.length, 4);
  assert.ok(Math.abs(pts[0].lng - 0.5) < 1e-6);
  assert.ok(Math.abs(pts[3].lng - 2) < 1e-6);
});

test("a simulated HCM→HN order walks every scan to delivered and publishes last-mile GPS points", async () => {
  await createShipmentForOrder(order("o1"));
  await startSimulation("o1", 600, { sleep: instant });
  await settle("o1");
  const types = await scansOf("o1");
  assert.equal(types[0], "picked_up");
  assert.equal(types.at(-2), "out_for_delivery");
  assert.equal(types.at(-1), "delivered");
  assert.ok(!types.includes("customs_cleared"));
  assert.ok(types.filter((t) => t === "arrived_hub").length >= 3);
  assert.ok(store.published.length >= 5);
  assert.ok(store.published.every((p) => p.channel === "gps:o1"));
  const last = store.published.at(-1)!.msg;
  assert.ok(Math.abs(last.lat - 21.04) < 0.01 && Math.abs(last.lng - 105.81) < 0.01);
  const [s] = await rows(`SELECT status, shipper_id, sim_speed FROM shipments WHERE order_id = 'o1'`);
  assert.equal(s.status, "delivered");
  assert.equal(s.shipper_id, null);
  assert.ok((await rows(`SELECT 1 FROM shipper_locations WHERE shipper_id = 'system'`)).length >= 1);
});

test("a simulated CN-GZ order includes customs_cleared", async () => {
  setSellerAddressLookup(async () => "Quảng Châu, Trung Quốc");
  await createShipmentForOrder(order("o2"));
  await startSimulation("o2", 3600, { sleep: instant });
  await settle("o2");
  const types = await scansOf("o2");
  assert.ok(types.includes("customs_cleared"));
  assert.ok(types.indexOf("arrived_hub") < types.indexOf("customs_cleared"));
  assert.equal(types.at(-1), "delivered");
});

test("starting twice is 409; on a delivered order is 409; speed 0 is 400", async () => {
  await createShipmentForOrder(order("o3"));
  await assert.rejects(() => startSimulation("o3", 0, { sleep: instant }), is(400));
  await assert.rejects(() => startSimulation("o3", 1.5, { sleep: instant }), is(400));
  await assert.rejects(() => startSimulation("o3", 3601, { sleep: instant }), is(400));
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await startSimulation("o3", 600, { sleep: () => gate });
  await assert.rejects(() => startSimulation("o3", 600, { sleep: instant }), is(409));
  release();
  await settle("o3");
  assert.equal((await rows(`SELECT status FROM shipments WHERE order_id = 'o3'`))[0].status, "delivered");
  await assert.rejects(() => startSimulation("o3", 600, { sleep: instant }), is(409));
  assert.equal(isSimulating("o3"), false);
});

test("a manual scan that moves the parcel first makes the runner stop without error", async () => {
  await createShipmentForOrder(order("o4"));
  let calls = 0;
  const sleep = async () => {
    if (++calls === 1) {
      await assignHubStaff("staff1", "HCM-Q7");
      await scan({ orderId: "o4", type: "arrived_hub", actorId: "staff1" });
    }
  };
  await startSimulation("o4", 600, { sleep });
  await settle("o4");
  assert.deepEqual(await scansOf("o4"), ["picked_up", "arrived_hub"]);
  assert.equal((await rows(`SELECT status FROM shipments WHERE order_id = 'o4'`))[0].status, "at_hub");
});

test("the view of a simulated shipment has speed = the given speed", async () => {
  await createShipmentForOrder(order("o5"));
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await startSimulation("o5", 1200, { sleep: () => gate });
  assert.equal((await getTrackingForUser("o5", "buyer1"))!.speed, 1200);
  release();
  await settle("o5");
});

test("an order without a pin still simulates to delivered along a straight last mile", async () => {
  await createShipmentForOrder(order("o6", "Hà Nội", null, null));
  await startSimulation("o6", 600, { sleep: instant });
  await settle("o6");
  assert.equal((await scansOf("o6")).at(-1), "delivered");
});

test("sim_speed is cleared when a run ends", async () => {
  await createShipmentForOrder(order("o-clear"));
  await startSimulation("o-clear", 600, { sleep: instant });
  await settle("o-clear");
  const [s] = await rows(`SELECT sim_speed FROM shipments WHERE order_id = 'o-clear'`);
  assert.equal(s.sim_speed, null);
});

// ---- characterization: simulating a cancelled order ----

test("starting a simulation on a cancelled shipment is 409", async () => {
  await createShipmentForOrder(order("o-cx"));
  await getDb().execute(sql`UPDATE shipments SET status = 'cancelled' WHERE order_id = 'o-cx'`);
  await assert.rejects(
    () => startSimulation("o-cx", 600, { sleep: instant }),
    (e: any) => e instanceof ScanError && e.status === 409 && e.message === "Đơn hàng đã kết thúc, không thể mô phỏng",
  );
  assert.equal(isSimulating("o-cx"), false);
});

test("an order cancelled mid-simulation stays cancelled and gets no further events", async () => {
  await createShipmentForOrder(order("o-cx2"));
  let cancelledAfter: string[] | null = null;
  const sleep = async () => {
    const [s] = await rows(`SELECT status FROM shipments WHERE order_id = 'o-cx2'`);
    if (s.status === "in_transit" && cancelledAfter === null) {
      cancelledAfter = await scansOf("o-cx2");
      await getDb().execute(sql`UPDATE shipments SET status = 'cancelled' WHERE order_id = 'o-cx2'`);
    }
  };
  await startSimulation("o-cx2", 600, { sleep });
  await settle("o-cx2");
  assert.ok(cancelledAfter, "the order should have reached in_transit");
  assert.equal((await rows(`SELECT status FROM shipments WHERE order_id = 'o-cx2'`))[0].status, "cancelled");
  assert.deepEqual(await scansOf("o-cx2"), cancelledAfter);
  assert.equal((await rows(`SELECT sim_speed FROM shipments WHERE order_id = 'o-cx2'`))[0].sim_speed, null);
});
