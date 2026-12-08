import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { setupTestDb, resetTables, teardownTestDb } from "./helpers/db";
import { setSellerAddressLookup } from "../lookup/seller";
import {
  OrderProcessing,
  ScanError,
  assignHubStaff,
  cancelShipmentForOrder,
  createShipmentForOrder,
  getTrackingForUser,
  listHubShipments,
  scan,
  setNow,
} from "../services/shipments";
import { internalRoutes } from "../routes/tracking.routes";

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
  await resetTables("shipments", "hub_staff", "outbox");
});

const order = (orderId: string, city = "Hà Nội"): OrderProcessing => ({
  eventId: `ev-${orderId}`,
  type: "order.processing",
  orderId,
  buyerId: "buyer1",
  sellerIds: ["seller1"],
  shipping: { fullName: "A", phone: "0900000000", line1: "1 Cầu Giấy", city },
  occurredAt: new Date().toISOString(),
});

const rows = async (q: string) => (await getDb().execute(sql.raw(q))).rows as any[];
const STAFF = "staff1";
const doScan = async (orderId: string, hub: string, type: any, note?: string) => {
  await assignHubStaff(STAFF, hub);
  return scan({ orderId, type, actorId: STAFF, note });
};

const JOURNEY: [string, string][] = [
  ["HCM-Q7", "picked_up"],
  ["HCM-Q7", "arrived_hub"],
  ["HCM-Q7", "departed_hub"],
  ["HCM-SORT", "arrived_hub"],
  ["HCM-SORT", "departed_hub"],
  ["HN-SORT", "arrived_hub"],
  ["HN-SORT", "departed_hub"],
  ["HN-CG", "arrived_hub"],
  ["HN-CG", "out_for_delivery"],
  ["HN-CG", "delivered"],
];

test("an HCM→Hà Nội order gets 5 legs via the air link and an eta", async () => {
  assert.deepEqual(await createShipmentForOrder(order("o1")), { created: true });
  const s = (await rows(`SELECT * FROM shipments WHERE order_id='o1'`))[0];
  assert.equal(s.status, "created");
  assert.equal(s.current_leg_seq, 1);
  assert.ok(s.eta);
  const legs = await rows(`SELECT seq, mode FROM shipment_legs ORDER BY seq`);
  assert.deepEqual(
    legs.map((l) => l.mode),
    ["road", "road", "air", "road", "last_mile"],
  );
});

test("the same order.processing twice creates one shipment", async () => {
  assert.equal((await createShipmentForOrder(order("o1"))).created, true);
  assert.equal((await createShipmentForOrder(order("o1"))).created, false);
  assert.equal((await rows(`SELECT 1 FROM shipments`)).length, 1);
  assert.equal((await rows(`SELECT 1 FROM shipment_legs`)).length, 5);
});

test("a full journey walks created → … → delivered with one event per scan", async () => {
  await createShipmentForOrder(order("o1"));
  const statuses: string[] = [];
  for (const [hub, type] of JOURNEY) statuses.push((await doScan("o1", hub, type)).status);
  assert.deepEqual(statuses, [
    "picked_up", "at_hub", "in_transit", "at_hub", "in_transit",
    "at_hub", "in_transit", "at_hub", "out_for_delivery", "delivered",
  ]);
  assert.equal((await rows(`SELECT 1 FROM tracking_events`)).length, 10);
  assert.ok((await rows(`SELECT 1 FROM shipment_legs WHERE status <> 'done'`)).length === 0);
  const view = (await getTrackingForUser("o1", "buyer1"))!;
  assert.equal(view.status, "delivered");
  assert.equal(view.events.length, 10);
  assert.equal(view.legs[0].from, "Người bán");
  assert.equal(view.legs[4].to, "Người nhận");
});

test("eta after arrived_hub at HCM-SORT equals now + 90 + 130 + 90 + 40 + 60 + 180 min", async () => {
  await createShipmentForOrder(order("o1"));
  const now = new Date("2026-12-08T10:00:00Z");
  setNow(() => now);
  let view: any;
  for (const [hub, type] of JOURNEY.slice(0, 4)) view = await doScan("o1", hub, type);
  assert.equal(view.status, "at_hub");
  assert.equal(
    new Date(view.eta).getTime(),
    now.getTime() + (90 + 130 + 90 + 40 + 60 + 180) * 60_000,
  );
  for (const [hub, type] of JOURNEY.slice(4)) view = await doScan("o1", hub, type);
  assert.equal(new Date(view.eta).getTime(), now.getTime());
});

test("scans out of order are refused with 409 and write nothing", async () => {
  await createShipmentForOrder(order("o1"));
  const refuse = async (hub: string, type: any) => {
    await assignHubStaff(STAFF, hub);
    await assert.rejects(
      () => scan({ orderId: "o1", type, actorId: STAFF }),
      (e: any) => e instanceof ScanError && e.status === 409,
    );
  };
  await refuse("HCM-Q7", "delivered");
  await refuse("HN-CG", "arrived_hub");
  await refuse("HCM-SORT", "picked_up"); // wrong hub
  await doScan("o1", "HCM-Q7", "picked_up");
  await refuse("HCM-Q7", "picked_up");
  assert.equal((await rows(`SELECT 1 FROM tracking_events`)).length, 1);
  assert.equal((await rows(`SELECT 1 FROM outbox`)).length, 1);
});

test("a user who is not hub staff gets 403 on scan", async () => {
  await createShipmentForOrder(order("o1"));
  await assert.rejects(
    () => scan({ orderId: "o1", type: "picked_up", actorId: "nobody" }),
    (e: any) => e instanceof ScanError && e.status === 403,
  );
});

test("each scan writes one outbox row on tracking-events keyed by orderId", async () => {
  await createShipmentForOrder(order("o1"));
  await doScan("o1", "HCM-Q7", "picked_up");
  await doScan("o1", "HCM-Q7", "arrived_hub");
  const out = await rows(`SELECT * FROM outbox ORDER BY created_at, id`);
  assert.equal(out.length, 2);
  for (const r of out) {
    assert.equal(r.topic, "tracking-events");
    assert.equal(r.key, "o1");
  }
  const evs = await rows(`SELECT event_id FROM tracking_events ORDER BY occurred_at, id`);
  const p = out[1].payload;
  assert.equal(p.type, "tracking.event");
  assert.equal(p.orderId, "o1");
  assert.equal(p.buyerId, "buyer1");
  assert.deepEqual(p.sellerIds, ["seller1"]);
  assert.equal(p.scan, "arrived_hub");
  assert.equal(p.hubName, "Kho Quận 7");
  assert.equal(p.shipmentStatus, "at_hub");
  assert.ok(p.eta && p.occurredAt);
  assert.deepEqual(new Set(out.map((r) => r.payload.eventId)), new Set(evs.map((e) => e.event_id)));
});

test("cancel of a created shipment cancels it and blocks picked_up", async () => {
  await createShipmentForOrder(order("o1"));
  assert.equal(await cancelShipmentForOrder("o1"), "cancelled");
  await assignHubStaff(STAFF, "HCM-Q7");
  await assert.rejects(
    () => scan({ orderId: "o1", type: "picked_up", actorId: STAFF }),
    (e: any) => e instanceof ScanError && e.status === 409,
  );
});

test("cancel after picked_up returns too_late and changes nothing", async () => {
  await createShipmentForOrder(order("o1"));
  await doScan("o1", "HCM-Q7", "picked_up");
  assert.equal(await cancelShipmentForOrder("o1"), "too_late");
  assert.equal((await rows(`SELECT status FROM shipments`))[0].status, "picked_up");
});

test("cancel twice returns cancelled both times", async () => {
  await createShipmentForOrder(order("o1"));
  assert.equal(await cancelShipmentForOrder("o1"), "cancelled");
  assert.equal(await cancelShipmentForOrder("o1"), "cancelled");
});

test("cancel before the shipment exists leaves a placeholder so a later order.processing creates nothing", async () => {
  assert.equal(await cancelShipmentForOrder("o9"), "cancelled");
  assert.deepEqual(await createShipmentForOrder(order("o9")), { created: false });
  const r = await rows(`SELECT status FROM shipments`);
  assert.deepEqual(r.map((x) => x.status), ["cancelled"]);
  assert.equal((await rows(`SELECT 1 FROM shipment_legs`)).length, 0);
});

test("POST /internal/shipments/:id/cancel without the internal secret is 401", async () => {
  process.env.INTERNAL_SECRET = "test-secret";
  await createShipmentForOrder(order("o1"));
  const app = new Hono().route("/internal", internalRoutes);
  const no = await app.request("/internal/shipments/o1/cancel", { method: "POST" });
  assert.equal(no.status, 401);
  const ok = await app.request("/internal/shipments/o1/cancel", {
    method: "POST",
    headers: { "x-internal-secret": "test-secret" },
  });
  assert.equal(ok.status, 200);
  await doScan("o1", "HCM-Q7", "picked_up").catch(() => {});
  await createShipmentForOrder(order("o2"));
  await doScan("o2", "HCM-Q7", "picked_up");
  const late = await app.request("/internal/shipments/o2/cancel", {
    method: "POST",
    headers: { "x-internal-secret": "test-secret" },
  });
  assert.equal(late.status, 409);
  assert.equal(
    (await late.json()).message,
    "Đơn đã được giao cho đơn vị vận chuyển, không thể huỷ",
  );
});

test("failed_attempt sends the parcel back to the hub and allows out_for_delivery again", async () => {
  await createShipmentForOrder(order("o1"));
  for (const [hub, type] of JOURNEY.slice(0, 9)) await doScan("o1", hub, type);
  const v = await doScan("o1", "HN-CG", "failed_attempt");
  assert.equal(v.status, "at_hub");
  assert.equal(v.currentLegSeq, 4);
  assert.equal((await rows(`SELECT attempts FROM shipments`))[0].attempts, 1);
  assert.equal((await doScan("o1", "HN-CG", "out_for_delivery")).status, "out_for_delivery");
  assert.equal((await doScan("o1", "HN-CG", "delivered")).status, "delivered");
});

test("getTrackingForUser hides an order from an unrelated buyer", async () => {
  await createShipmentForOrder(order("o1"));
  assert.equal(await getTrackingForUser("o1", "stranger"), null);
  assert.ok(await getTrackingForUser("o1", "buyer1"));
  assert.ok(await getTrackingForUser("o1", "seller1"));
  await assignHubStaff("hubguy", "HCM-SORT");
  assert.ok(await getTrackingForUser("o1", "hubguy"));
});

test("listHubShipments shows next actions for the staff hub", async () => {
  await createShipmentForOrder(order("o1"));
  assert.equal(await listHubShipments("nobody"), null);
  await assignHubStaff(STAFF, "HCM-Q7");
  const r = (await listHubShipments(STAFF))!;
  assert.equal(r.hub.code, "HCM-Q7");
  assert.deepEqual(r.shipments, [{ orderId: "o1", status: "created", nextActions: ["picked_up"] }]);
  await assignHubStaff(STAFF, "HN-CG");
  assert.deepEqual((await listHubShipments(STAFF))!.shipments, []);
});
