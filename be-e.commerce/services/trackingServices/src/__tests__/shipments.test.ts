import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import polyline from "@mapbox/polyline";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { setupTestDb, resetTables, teardownTestDb } from "./helpers/db";
import { setSellerAddressLookup } from "../lookup/seller";
import { setOsrmFetch } from "../geo/osrm";
import {
  OrderProcessing,
  ScanError,
  applyScan,
  coarseAddress,
  assignHubStaff,
  cancelShipmentForOrder,
  createShipmentForOrder,
  getTrackingForUser,
  listHubShipments,
  scan,
  setNow,
  setOnDelivered,
} from "../services/shipments";
import { internalRoutes } from "../routes/tracking.routes";
import { completeDelivery } from "../services/shippers";
import { giveTo } from "./helpers/dispatch";

const offline = (async () => {
  throw new Error("OSRM is offline in tests");
}) as unknown as typeof fetch;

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
  await resetTables("shipments", "hub_staff", "shippers", "outbox");
  await getDb().execute(sql`UPDATE hub_links SET polyline = NULL`);
});
afterEach(() => {
  delete process.env.OSRM_URL;
  setOsrmFetch(offline);
  setOnDelivered(null);
});

const order = (
  orderId: string,
  city = "Hà Nội",
  pin: { lat: number | null; lng: number | null } | null = null,
): OrderProcessing => ({
  eventId: `ev-${orderId}`,
  type: "order.processing",
  orderId,
  buyerId: "buyer1",
  sellerIds: ["seller1"],
  shipping: { fullName: "A", phone: "0900000000", line1: "1 Cầu Giấy", city, ...(pin ?? {}) },
  occurredAt: new Date().toISOString(),
});

const rows = async (q: string) => (await getDb().execute(sql.raw(q))).rows as any[];
const STAFF = "staff1";
const doScan = async (orderId: string, hub: string, type: any, note?: string) => {
  await assignHubStaff(STAFF, hub);
  // Handing a parcel out needs a shipper of that hub who accepted it.
  if (type === "out_for_delivery") {
    const [s] = await rows(`SELECT status FROM shipments WHERE order_id = '${orderId}'`);
    if (s.status === "at_hub") await giveTo(`ship-${hub}`, [orderId], STAFF, hub);
  }
  // Once a parcel is out with a shipper, only that shipper closes the last mile.
  if (type === "delivered" || type === "failed_attempt") {
    return completeDelivery(orderId, `ship-${hub}`, type === "delivered" ? "delivered" : "failed", note);
  }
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
  assert.equal((await rows(`SELECT 1 FROM outbox WHERE payload->>'type' = 'tracking.event'`)).length, 1);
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
  const out = await rows(`SELECT * FROM outbox WHERE payload->>'type' = 'tracking.event' ORDER BY created_at, id`);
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
  assert.deepEqual(r.shipments, [
    {
      orderId: "o1",
      status: "created",
      nextActions: ["picked_up"],
      recipient: "A",
      // HCM-Q7 is not the last-mile hub, so its staff see only the city.
      address: "Hà Nội",
      shipperId: null,
      createdAt: r.shipments[0].createdAt,
      daysLate: 0, attempts: 0, redeliver: null,
      nextLeg: { from: "Người bán", to: "Kho Quận 7", mode: "road" },
      carrier: null,
      transport: null,
      dispatch: null,
      dispatchable: true,
    },
  ]);
  assert.ok(!Number.isNaN(Date.parse(r.shipments[0].createdAt)));
  await assignHubStaff(STAFF, "HN-CG");
  assert.deepEqual((await listHubShipments(STAFF))!.shipments, []);
});

// ---- phase 3: geometry, customs, shippers ----

const PIN = { lat: 21.0381, lng: 105.7826 };
const PIN_LINE = polyline.encode([
  [21.0333, 105.79],
  [21.0381, 105.7826],
]);

const hubPoint = async (code: string) => {
  const [h] = await rows(`SELECT lat, lng FROM hubs WHERE code='${code}'`);
  return { lat: h.lat, lng: h.lng };
};

const osrmReplying = (calls: string[]) =>
  (async (url: string) => {
    calls.push(String(url));
    return new Response(
      JSON.stringify({ code: "Ok", routes: [{ geometry: PIN_LINE, distance: 1200, duration: 300 }] }),
    );
  }) as unknown as typeof fetch;

test("a pinned order's last leg ends at the pin and carries the OSRM polyline", async () => {
  process.env.OSRM_URL = "http://osrm.test:5000";
  const calls: string[] = [];
  setOsrmFetch(osrmReplying(calls));
  await createShipmentForOrder(order("o1", "Hà Nội", PIN));
  const s = (await rows(`SELECT dest_lat, dest_lng FROM shipments`))[0];
  assert.deepEqual({ lat: s.dest_lat, lng: s.dest_lng }, PIN);
  assert.equal(calls.length, 1);
  const hn = await hubPoint("HN-CG");
  assert.ok(calls[0].includes(`/route/v1/driving/${hn.lng},${hn.lat};${PIN.lng},${PIN.lat}`));
  const last = (await rows(`SELECT mode, polyline FROM shipment_legs ORDER BY seq DESC LIMIT 1`))[0];
  assert.equal(last.mode, "last_mile");
  assert.equal(last.polyline, PIN_LINE);
  const view = (await getTrackingForUser("o1", "buyer1"))!;
  const leg = view.legs[view.legs.length - 1];
  assert.deepEqual(leg.fromPoint, hn);
  assert.deepEqual(leg.toPoint, PIN);
  assert.equal(leg.shape, "path");
  assert.equal(leg.polyline, PIN_LINE);
});

test("an order without a pin ends at the delivery hub and its last leg is straight", async () => {
  process.env.OSRM_URL = "http://osrm.test:5000";
  const calls: string[] = [];
  setOsrmFetch(osrmReplying(calls));
  await createShipmentForOrder(order("o1"));
  await createShipmentForOrder(order("o2", "Hà Nội", { lat: null, lng: null }));
  assert.equal(calls.length, 0);
  const hn = await hubPoint("HN-CG");
  for (const s of await rows(`SELECT dest_lat, dest_lng FROM shipments`)) {
    assert.deepEqual({ lat: s.dest_lat, lng: s.dest_lng }, hn);
  }
  const view = (await getTrackingForUser("o1", "buyer1"))!;
  const leg = view.legs[view.legs.length - 1];
  assert.deepEqual(leg.toPoint, hn);
  assert.equal(leg.polyline, null);
  assert.equal(leg.shape, "straight");
});

test("OSRM down: the shipment is still created with straight legs", async () => {
  process.env.OSRM_URL = "http://osrm.test:5000";
  setOsrmFetch(offline);
  assert.deepEqual(await createShipmentForOrder(order("o1", "Hà Nội", PIN)), { created: true });
  const s = (await rows(`SELECT dest_lat, dest_lng FROM shipments`))[0];
  assert.deepEqual({ lat: s.dest_lat, lng: s.dest_lng }, PIN);
  assert.equal((await rows(`SELECT 1 FROM shipment_legs WHERE polyline IS NOT NULL`)).length, 0);
  const view = (await getTrackingForUser("o1", "buyer1"))!;
  assert.deepEqual(
    view.legs.map((l) => l.shape),
    ["straight", "straight", "arc", "straight", "straight"],
  );
  assert.deepEqual(view.legs[4].toPoint, PIN);
});

test("the view marks the air leg arc, road legs path (link polyline) and the first leg with fromPoint null", async () => {
  // o1 is created before any link has a polyline (like a phase 2 shipment).
  await createShipmentForOrder(order("o1"));
  await getDb().execute(sql`UPDATE hub_links SET polyline = 'LINK' WHERE mode = 'road'`);
  await createShipmentForOrder(order("o2"));
  assert.deepEqual(
    (await rows(`SELECT l.polyline FROM shipment_legs l JOIN shipments s ON s.id = l.shipment_id
                 WHERE s.order_id = 'o2' ORDER BY l.seq`)).map((r) => r.polyline),
    [null, "LINK", null, "LINK", null],
  );
  for (const id of ["o1", "o2"]) {
    const view = (await getTrackingForUser(id, "buyer1"))!;
    assert.equal(view.speed, 1);
    assert.equal(view.lastLocation, null);
    assert.deepEqual(
      view.legs.map((l) => [l.mode, l.shape, l.polyline, l.plannedMin]),
      [
        ["road", "straight", null, 120],
        ["road", "path", "LINK", 45],
        ["air", "arc", null, 130],
        ["road", "path", "LINK", 40],
        ["last_mile", "straight", null, 180],
      ],
    );
    assert.equal(view.legs[0].fromPoint, null);
    assert.deepEqual(view.legs[0].toPoint, await hubPoint("HCM-Q7"));
    assert.deepEqual(view.legs[2].fromPoint, await hubPoint("HCM-SORT"));
    assert.deepEqual(view.legs[2].toPoint, await hubPoint("HN-SORT"));
  }
});

const is = (status: number) => (e: any) => e instanceof ScanError && e.status === status;

const toCustoms = async () => {
  setSellerAddressLookup(async () => "Quảng Châu, Trung Quốc");
  await createShipmentForOrder(order("o1"));
  for (const type of ["picked_up", "arrived_hub", "departed_hub"]) await doScan("o1", "CN-GZ", type);
};

test("a CN-GZ order: arrived_hub at CUS-HAN gives in_customs; departed_hub is 409 until customs_cleared", async () => {
  const t0 = new Date("2026-12-08T10:00:00Z");
  setNow(() => t0);
  await toCustoms();
  const legs = (await getTrackingForUser("o1", "buyer1"))!.legs;
  assert.deepEqual(
    legs.map((l) => [l.from, l.mode]),
    [
      ["Người bán", "road"],
      ["Kho Quảng Châu", "air"],
      ["Kho ngoại quan Nội Bài", "road"],
      ["Trung tâm phân loại Hà Nội", "road"],
      ["Kho Cầu Giấy", "last_mile"],
    ],
  );
  assert.equal(legs[1].shape, "arc");

  // Remaining after CUS-HAN: handling 240 + 45 + HN-SORT 90 + 40 + HN-CG 60 + last mile 180.
  const rest = (240 + 45 + 90 + 40 + 60 + 180) * 60_000;
  const v = await doScan("o1", "CUS-HAN", "arrived_hub");
  assert.equal(v.status, "in_customs");
  assert.equal(v.legs[1].status, "done");
  assert.equal(new Date(v.eta!).getTime(), t0.getTime() + rest);

  await assert.rejects(() => doScan("o1", "CUS-HAN", "departed_hub"), is(409));
  await assert.rejects(() => doScan("o1", "CUS-HAN", "out_for_delivery"), is(409));
  assert.deepEqual((await listHubShipments(STAFF))!.shipments[0].nextActions, ["customs_cleared"]);

  const t1 = new Date("2026-12-08T15:00:00Z");
  setNow(() => t1);
  const cleared = await doScan("o1", "CUS-HAN", "customs_cleared");
  assert.equal(cleared.status, "at_hub");
  assert.equal(cleared.currentLegSeq, 2);
  assert.equal(new Date(cleared.eta!).getTime(), t1.getTime() + rest);
  assert.equal((await doScan("o1", "CUS-HAN", "departed_hub")).status, "in_transit");
});

test("customs_cleared by staff of another hub is 409", async () => {
  await toCustoms();
  await doScan("o1", "CUS-HAN", "arrived_hub");
  await assert.rejects(() => doScan("o1", "HN-SORT", "customs_cleared"), is(409));
  assert.equal((await rows(`SELECT status FROM shipments`))[0].status, "in_customs");
});

test("out_for_delivery naming anyone but the shipper who accepted is 409; with that shipper it sets shipper_id", async () => {
  await createShipmentForOrder(order("o1"));
  for (const [hub, type] of JOURNEY.slice(0, 8)) await doScan("o1", hub, type);
  await getDb().execute(sql`INSERT INTO shippers (user_id, hub_id)
    SELECT 'shipQ7', id FROM hubs WHERE code = 'HCM-Q7'
    UNION ALL SELECT 'shipCG', id FROM hubs WHERE code = 'HN-CG'`);
  await assignHubStaff(STAFF, "HN-CG");
  await giveTo("shipCG", ["o1"], STAFF, "HN-CG");
  const go = (shipperId: string) =>
    scan({ orderId: "o1", type: "out_for_delivery", actorId: STAFF, shipperId });
  for (const bad of ["shipQ7", "nobody"]) {
    await assert.rejects(
      () => go(bad),
      (e: any) => is(409)(e) && e.message === "Shipper khác đã nhận đơn này",
    );
  }
  assert.equal((await rows(`SELECT status FROM shipments`))[0].status, "at_hub");
  const v = await go("shipCG");
  assert.equal(v.status, "out_for_delivery");
  assert.equal((await rows(`SELECT shipper_id FROM shipments`))[0].shipper_id, "shipCG");
});

test("hub staff cannot hand a parcel out without a shipper", async () => {
  await createShipmentForOrder(order("o1"));
  for (const [hub, type] of JOURNEY.slice(0, 8)) await doScan("o1", hub, type);
  await assignHubStaff(STAFF, "HN-CG");
  await assert.rejects(
    () => scan({ orderId: "o1", type: "out_for_delivery", actorId: STAFF }),
    (e: any) => is(400)(e) && e.message === "Hãy giao đơn cho shipper trước",
  );
  assert.equal((await rows(`SELECT status FROM shipments`))[0].status, "at_hub");
});

test("after a failed attempt the parcel needs a new acceptance, which the same shipper may give", async () => {
  await createShipmentForOrder(order("o1"));
  for (const [hub, type] of JOURNEY.slice(0, 9)) await doScan("o1", hub, type);
  await doScan("o1", "HN-CG", "failed_attempt");
  assert.equal((await rows(`SELECT shipper_id FROM shipments`))[0].shipper_id, null);
  await assert.rejects(() => scan({ orderId: "o1", type: "out_for_delivery", actorId: STAFF }), is(400));
  const v = await doScan("o1", "HN-CG", "out_for_delivery");
  assert.equal(v.status, "out_for_delivery");
  assert.equal((await rows(`SELECT shipper_id FROM shipments`))[0].shipper_id, "ship-HN-CG");
});

test("hub staff cannot mark a parcel delivered or failed while a shipper has it", async () => {
  await createShipmentForOrder(order("o1"));
  for (const [hub, type] of JOURNEY.slice(0, 9)) await doScan("o1", hub, type);
  await assignHubStaff(STAFF, "HN-CG");
  assert.deepEqual((await listHubShipments(STAFF))!.shipments[0].nextActions, []);
  for (const type of ["delivered", "failed_attempt"] as const) {
    await assert.rejects(
      () => scan({ orderId: "o1", type, actorId: STAFF }),
      (e: any) => is(409)(e) && e.message === "Đơn đang do shipper giao, chỉ shipper xác nhận được",
    );
  }
  assert.equal((await rows(`SELECT status FROM shipments`))[0].status, "out_for_delivery");
  assert.equal((await completeDelivery("o1", "ship-HN-CG", "delivered")).status, "delivered");
});

test("the hub list names the shipper of a parcel out for delivery", async () => {
  await createShipmentForOrder(order("o1"));
  for (const [hub, type] of JOURNEY.slice(0, 9)) await doScan("o1", hub, type);
  const item = (await listHubShipments(STAFF))!.shipments[0];
  assert.equal(item.status, "out_for_delivery");
  assert.equal(item.shipperId, "ship-HN-CG");
});

test("picked_up no longer sets shipper_id", async () => {
  await createShipmentForOrder(order("o1"));
  await doScan("o1", "HCM-Q7", "picked_up");
  assert.equal((await rows(`SELECT shipper_id FROM shipments`))[0].shipper_id, null);
  const [ev] = await rows(`SELECT actor_id, actor_role FROM tracking_events`);
  assert.deepEqual([ev.actor_id, ev.actor_role], [STAFF, "hub_staff"]);
});

test("a system actor scans picked_up at the hub the next action expects without being hub staff", async () => {
  await createShipmentForOrder(order("o1"));
  const v = await applyScan({
    orderId: "o1",
    type: "picked_up",
    actor: { id: "sim", role: "system", hubId: null },
  });
  assert.equal(v.status, "picked_up");
  const [ev] = await rows(`SELECT e.actor_id, e.actor_role, h.code FROM tracking_events e JOIN hubs h ON h.id = e.hub_id`);
  assert.deepEqual([ev.actor_id, ev.actor_role, ev.code], ["sim", "system", "HCM-Q7"]);
  await assert.rejects(
    () => applyScan({ orderId: "o1", type: "departed_hub", actor: { id: "sim", role: "system", hubId: null } }),
    is(409),
  );
});

test("delivered calls the onDelivered hook once, after the commit", async () => {
  const seen: string[] = [];
  setOnDelivered(async (orderId) => {
    const [s] = await rows(`SELECT status FROM shipments WHERE order_id = '${orderId}'`);
    seen.push(`${orderId}:${s.status}`);
  });
  await createShipmentForOrder(order("o1"));
  for (const [hub, type] of JOURNEY) await doScan("o1", hub, type);
  assert.deepEqual(seen, ["o1:delivered"]);
});

test("an address that names no province is delivered from the hub nearest the map pin", async () => {
  // Typed city "1" with a pin at Dầu Giây (Đồng Nai): Kho Đồng Nai, not the Quận 7 default.
  await createShipmentForOrder(order("o-pin-dn", "1", { lat: 10.9776, lng: 107.1081 }));
  const [last] = await rows(
    `SELECT h.code FROM shipment_legs l JOIN shipments s ON s.id = l.shipment_id
       JOIN hubs h ON h.id = l.from_hub_id
      WHERE s.order_id = 'o-pin-dn' AND l.mode = 'last_mile'`,
  );
  assert.equal(last.code, "DNAI");

  // Without a pin the default stays Kho Quận 7.
  await createShipmentForOrder(order("o-nopin", "1"));
  const [fallback] = await rows(
    `SELECT h.code FROM shipment_legs l JOIN shipments s ON s.id = l.shipment_id
       JOIN hubs h ON h.id = l.from_hub_id
      WHERE s.order_id = 'o-nopin' AND l.mode = 'last_mile'`,
  );
  assert.equal(fallback.code, "HCM-Q7");
});

test("only the last-mile hub's staff see the exact buyer location", async () => {
  await createShipmentForOrder(order("o1", "Hà Nội", { lat: 21.04123, lng: 105.81678 }));
  await getDb().execute(sql`UPDATE shipment_legs SET polyline = '_p~iF~ps|U_ulLnnqC' WHERE mode = 'last_mile'`);
  for (const [hub, type] of JOURNEY.slice(0, 7)) await doScan("o1", hub, type);
  await assignHubStaff("sortStaff", "HN-SORT");
  await assignHubStaff("cgStaff", "HN-CG");
  const lastMile = (v: any) => v.legs.find((l: any) => l.mode === "last_mile");

  const other = (await getTrackingForUser("o1", "sortStaff"))!;
  assert.deepEqual(lastMile(other).toPoint, { lat: 21.04, lng: 105.82 });
  assert.equal(lastMile(other).polyline, null);
  assert.equal(lastMile(other).shape, "straight");
  const otherItem = (await listHubShipments("sortStaff"))!.shipments[0];
  assert.equal(otherItem.address, "Hà Nội");

  const exact = (await getTrackingForUser("o1", "cgStaff"))!;
  assert.deepEqual(lastMile(exact).toPoint, { lat: 21.04123, lng: 105.81678 });
  assert.equal(lastMile(exact).polyline, "_p~iF~ps|U_ulLnnqC");
  assert.equal((await listHubShipments("cgStaff"))!.shipments[0].address, "1 Cầu Giấy, Hà Nội");

  for (const who of ["buyer1", "seller1"]) {
    const v = (await getTrackingForUser("o1", who))!;
    assert.deepEqual(lastMile(v).toPoint, { lat: 21.04123, lng: 105.81678 });
    assert.equal(lastMile(v).polyline, "_p~iF~ps|U_ulLnnqC");
  }
});

test("coarseAddress keeps only a non-empty last comma part", () => {
  assert.equal(coarseAddress("12 Nguyễn Trãi"), "");
  assert.equal(coarseAddress("12 Nguyễn Trãi, "), "");
  assert.equal(coarseAddress("12 A, , "), "");
  assert.equal(coarseAddress("12 A, Hà Nội"), "Hà Nội");
  assert.equal(coarseAddress(null), null);
});

// Characterization: the view scan() returns to another hub's staff is already coarse.
test("scan() returns a coarse view to staff of a hub other than the last-mile hub", async () => {
  await createShipmentForOrder(order("o1", "Hà Nội", { lat: 21.04123, lng: 105.81678 }));
  await getDb().execute(sql`UPDATE shipment_legs SET polyline = '_p~iF~ps|U_ulLnnqC' WHERE mode = 'last_mile'`);
  let view: any;
  for (const [hub, type] of JOURNEY.slice(0, 7)) view = await doScan("o1", hub, type);
  const lastMile = view.legs.find((l: any) => l.mode === "last_mile");
  assert.deepEqual(lastMile.toPoint, { lat: 21.04, lng: 105.82 });
  assert.equal(lastMile.polyline, null);
});
