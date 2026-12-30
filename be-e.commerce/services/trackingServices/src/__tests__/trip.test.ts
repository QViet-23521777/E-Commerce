import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { setOsrmFetch } from "../geo/osrm";
import { acceptLocation } from "../gps/location";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import trackingRoutes from "../routes/tracking.routes";
import { ScanError, assignHubStaff, getTrackingForUser, setNow } from "../services/shipments";
import { completeDelivery, listShipperJobs, removeShipper } from "../services/shippers";
import { goNext, nearestFirst, startTrip, stopTrip, wayFor } from "../services/trip";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { makeDriver, rows } from "./helpers/dispatch";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const NOPIN = "33333333-3333-4333-8333-333333333333";
const THEIRS = "44444444-4444-4444-8444-444444444444";
const KM = 1 / 111.195; // of latitude
const PIN_A = { lat: 10.8, lng: 106.7 };
const PIN_B = { lat: 10.8 + 2 * KM, lng: 106.7 };
const from = (p: { lat: number; lng: number }, km: number) => ({ lat: p.lat + km * KM, lng: p.lng });

let store: MemoryGpsStore;
let clock = 0;
const later = (sec = 60) => {
  clock += sec * 1000;
};
const is = (status: number) => (e: any) => e instanceof ScanError && e.status === status;
const view = async (orderId: string, who = `buyer-${orderId}`) => (await getTrackingForUser(orderId, who))!;
const send = (orderId: string, p: { lat: number; lng: number }) => {
  later();
  return acceptLocation(orderId, "me", p);
};
const current = async () => (await rows(`SELECT s.order_id FROM shippers d JOIN shipments s ON s.id = d.current_shipment_id WHERE d.user_id = 'me'`))[0]?.order_id ?? null;

const put = async (orderId: string, shipper: string, pin: { lat: number; lng: number } | null) => {
  await getDb().execute(sql`WITH h AS (SELECT id, lat, lng FROM hubs WHERE code = 'HCM-Q7'), s AS (
      INSERT INTO shipments (order_id, buyer_id, seller_ids, status, shipper_id, current_leg_seq, dest_lat, dest_lng)
      SELECT ${orderId}, ${`buyer-${orderId}`}, ARRAY['seller1'], 'out_for_delivery', ${shipper}, 2,
        coalesce(${pin?.lat ?? null}::float8, h.lat), coalesce(${pin?.lng ?? null}::float8, h.lng) FROM h RETURNING id)
    INSERT INTO shipment_legs (shipment_id, seq, from_hub_id, to_hub_id, mode, status, planned_min, carrier_id, departed_at)
    SELECT s.id, 1, NULL, h.id, 'road', 'done', 10, NULL, now() FROM s, h
    UNION ALL SELECT s.id, 2, h.id, NULL, 'last_mile', 'in_transit', 30, ${shipper}, now() FROM s, h`);
};

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
});
after(async () => {
  setNow(null);
  delete process.env.OSRM_URL;
  await teardownTestDb();
});
beforeEach(async () => {
  clock = new Date("2026-12-30T08:00:00Z").getTime();
  setNow(() => new Date(clock));
  store = new MemoryGpsStore();
  setGpsStore(store);
  await resetTables("shipments", "shippers", "hub_staff", "outbox");
  await makeDriver("me", "HCM-Q7");
  await makeDriver("other", "HCM-Q7");
  await put(NOPIN, "me", null);
  await put(B, "me", PIN_B);
  await put(A, "me", PIN_A);
  await put(THEIRS, "other", PIN_A);
});

test("nearestFirst puts stops without a pin last and keeps their order", () => {
  const s = (id: string, pin: { lat: number; lng: number } | null) => ({ id, pin });
  const got = nearestFirst([s("x", null), s("b", PIN_B), s("y", null), s("a", PIN_A)], from(PIN_A, -1));
  assert.deepEqual(got.map((g) => g.id), ["a", "b", "x", "y"]);
});

test("a trip starts at the nearest stop and only that buyer sees the shipper", async () => {
  assert.deepEqual(await startTrip("me", from(PIN_A, -1)), { currentOrderId: A });
  assert.deepEqual(await startTrip("me", PIN_B), { currentOrderId: A }, "a second start changes nothing");
  assert.equal(await send(A, from(PIN_A, -1)), "accepted");
  assert.equal((await view(A)).heading, true);
  assert.equal((await view(A)).lastLocation!.lat, from(PIN_A, -1).lat);
  assert.ok((await view(A, "seller1")).lastLocation);
  for (const waiting of [B, NOPIN]) {
    for (const who of [`buyer-${waiting}`, "seller1"]) {
      const v = await view(waiting, who);
      assert.deepEqual([v.heading, v.lastLocation], [false, null]);
    }
  }
  assert.deepEqual([...new Set(store.published.map((p) => p.msg.orderId))], [A]);
  await assignHubStaff("staff", "HCM-Q7");
  assert.deepEqual([(await view(A, "staff")).heading, (await view(A, "staff")).lastLocation], [false, null]);
});

test("a point sent for an order that is not the current stop is dropped", async () => {
  await startTrip("me", PIN_A);
  assert.equal(await send(B, PIN_A), "ignored");
  assert.equal(await store.getLast(B), null);
  assert.equal(store.published.length, 0);
  assert.equal((await rows(`SELECT 1 FROM shipper_locations`)).length, 0);
});

test("without a trip no point is taken", async () => {
  assert.equal(await send(A, PIN_A), "ignored");
  assert.equal((await view(A)).lastLocation, null);
});

test("the shipper can bring another one first; a late point for the old one changes nothing", async () => {
  await startTrip("me", from(PIN_A, -1));
  await send(A, from(PIN_A, -1));
  assert.deepEqual(await goNext("me", B), { currentOrderId: B });
  assert.deepEqual([(await view(A)).heading, (await view(A)).lastLocation], [false, null]);
  assert.equal(await store.getLast(A), null);
  assert.equal(await send(A, from(PIN_A, -1)), "ignored");
  assert.equal((await view(A)).lastLocation, null);
  assert.equal((await view(B)).heading, true);
  await assert.rejects(() => goNext("me", THEIRS), is(403));
  await assert.rejects(() => goNext("me", "55555555-5555-4555-8555-555555555555"), is(404));
  await getDb().execute(sql`UPDATE shipments SET status = 'delivered' WHERE order_id = ${A}`);
  await assert.rejects(() => goNext("me", A), is(409));
  await assert.rejects(() => startTrip("stranger"), is(403));
});

test("pausing hides the shipper; starting again picks the nearest", async () => {
  await startTrip("me", PIN_A);
  await send(A, from(PIN_A, -1));
  assert.deepEqual(await stopTrip("me"), { currentOrderId: null });
  assert.deepEqual([(await view(A)).heading, (await view(A)).lastLocation], [false, null]);
  assert.equal(await store.getLast(A), null);
  assert.deepEqual(await startTrip("me", PIN_B), { currentOrderId: B });
});

test("after a delivery the next buyer sees nothing until the shipper is 300 m away", async () => {
  await startTrip("me", from(PIN_A, -1));
  await send(A, PIN_A);
  await completeDelivery(A, "me", "delivered");
  assert.equal(await current(), B);
  assert.equal((await view(B)).heading, true);
  process.env.OSRM_URL = "http://osrm.test:5000";
  setOsrmFetch((async () => assert.fail("no road may be asked for while hidden")) as unknown as typeof fetch);
  for (const km of [0, 0.29]) {
    assert.equal(await send(B, from(PIN_A, km)), "accepted");
    assert.equal((await view(B)).lastLocation, null);
    assert.equal(await store.getLast(B), null);
    assert.equal(await wayFor(B, `buyer-${B}`), null);
  }
  assert.equal(store.published.filter((p) => p.msg.orderId === B).length, 0);
  assert.equal((await store.getDrivers(["me"])).get("me")!.lat, from(PIN_A, 0.29).lat, "the hub still knows where the driver is");
  await send(B, from(PIN_A, 0.4));
  assert.equal((await view(B)).lastLocation!.lat, from(PIN_A, 0.4).lat);
  await send(B, from(PIN_A, 0.2));
  assert.equal((await view(B)).lastLocation!.lat, from(PIN_A, 0.2).lat, "once shown it does not flicker");
});

test("one wild GPS fix does not pass for having left the last door", async () => {
  await startTrip("me", from(PIN_A, -1));
  await send(A, PIN_A);
  await completeDelivery(A, "me", "delivered");
  later(-53); // 7 s after the last point
  await assert.rejects(() => send(B, from(PIN_A, 0.8)), is(422));
  await send(B, PIN_A);
  assert.equal((await view(B)).lastLocation, null);
});

test("a neighbour of the last buyer sees the shipper right away", async () => {
  await getDb().execute(sql`UPDATE shipments SET dest_lat = ${from(PIN_A, 0.25).lat} WHERE order_id = ${B}`);
  await startTrip("me", from(PIN_A, -1));
  await send(A, PIN_A);
  await completeDelivery(A, "me", "delivered");
  await send(B, PIN_A);
  assert.ok((await view(B)).lastLocation);
});

test("a failed stop moves on too, and the last stop ends the trip", async () => {
  await startTrip("me", PIN_A);
  await send(A, PIN_A);
  await completeDelivery(A, "me", "failed", "vắng nhà");
  assert.equal(await current(), B);
  await completeDelivery(B, "me", "delivered");
  assert.equal(await current(), NOPIN);
  await completeDelivery(NOPIN, "me", "delivered");
  assert.equal(await current(), null);
  assert.equal((await listShipperJobs("me"))!.currentOrderId, null);
  await assert.rejects(() => startTrip("me"), is(409));
});

test("finishing a stop that was not the current one keeps the trip but hides the shipper at that door", async () => {
  await startTrip("me", from(PIN_B, 3));
  assert.equal(await current(), B);
  await send(B, PIN_A);
  assert.ok((await view(B)).lastLocation);
  await completeDelivery(A, "me", "delivered");
  assert.equal(await current(), B);
  assert.equal((await view(B)).lastLocation, null);
  await send(B, PIN_A);
  assert.equal((await view(B)).lastLocation, null);
  const told = await rows(`SELECT payload FROM outbox WHERE payload->>'kind' = 'trip'`);
  assert.ok(told.at(-1)!.payload.recipients.includes(`buyer-${B}`), "their page must drop the old point");
});

test("pausing and starting again at the last door still hides the shipper", async () => {
  await startTrip("me", from(PIN_A, -1));
  await completeDelivery(A, "me", "delivered");
  await stopTrip("me");
  await startTrip("me", PIN_A);
  await send(B, PIN_A);
  assert.equal((await view(B)).lastLocation, null);
});

test("an order without a pin is hidden around where the shipper was", async () => {
  await startTrip("me", PIN_A);
  await goNext("me", NOPIN);
  await send(NOPIN, from(PIN_A, -2));
  await completeDelivery(NOPIN, "me", "delivered");
  assert.equal(await current(), A);
  await send(A, from(PIN_A, -2));
  assert.equal((await view(A)).lastLocation, null);
  await send(A, from(PIN_A, -1.6));
  assert.ok((await view(A)).lastLocation);
});

test("when the server stopped right after a delivery, the next look still hides the shipper", async () => {
  await startTrip("me", from(PIN_A, -1));
  await getDb().execute(sql`UPDATE shipments SET status = 'delivered' WHERE order_id = ${A}`);
  assert.equal((await listShipperJobs("me"))!.currentOrderId, B);
  await send(B, PIN_A);
  assert.equal((await view(B)).lastLocation, null);
});

test("a simulated delivery shows its point, and a leftover speed alone shows nothing", async () => {
  await getDb().execute(sql`UPDATE shipments SET sim_speed = 60 WHERE order_id = ${A}`);
  assert.equal((await view(A)).heading, false);
  await acceptLocation(A, "system", PIN_A, { simulated: true });
  assert.deepEqual([(await view(A)).heading, (await view(A)).lastLocation!.lat], [true, PIN_A.lat]);
});

test("a delivery without a trip running starts none, but is remembered", async () => {
  await completeDelivery(A, "me", "delivered");
  assert.equal(await current(), null);
  await startTrip("me", PIN_A);
  await send(B, PIN_A);
  assert.equal((await view(B)).lastLocation, null);
});

test("a stop that ended elsewhere shows nobody and is replaced on the next look", async () => {
  await startTrip("me", from(PIN_A, -1));
  await send(A, PIN_A);
  await getDb().execute(sql`UPDATE shipments SET shipper_id = 'other' WHERE order_id = ${A}`);
  assert.deepEqual([(await view(A)).heading, (await view(A)).lastLocation], [false, null]);
  assert.equal((await listShipperJobs("me"))!.currentOrderId, B);
  assert.equal(await current(), B);
});

test("a removed shipper is seen by nobody", async () => {
  await startTrip("me", PIN_A);
  await send(A, from(PIN_A, -1));
  await getDb().execute(sql`DELETE FROM outbox`);
  await removeShipper("me");
  const told = await rows(`SELECT payload FROM outbox WHERE payload->>'kind' = 'trip'`);
  assert.ok(told[0].payload.recipients.includes(`buyer-${A}`));
  assert.deepEqual([(await view(A)).heading, (await view(A)).lastLocation], [false, null]);
});

test("switching works while Redis is down, and shows no old point afterwards", async () => {
  await startTrip("me", from(PIN_A, -1));
  await send(A, from(PIN_A, -1));
  store.failing = true;
  assert.deepEqual(await goNext("me", B), { currentOrderId: B });
  await completeDelivery(B, "me", "delivered");
  store.failing = false;
  await goNext("me", NOPIN);
  assert.equal((await view(A)).lastLocation, null);
});

test("two switches at once leave exactly one current stop", async () => {
  await startTrip("me", PIN_A);
  await Promise.all([goNext("me", B), goNext("me", NOPIN), completeDelivery(A, "me", "delivered"), listShipperJobs("me")]);
  assert.ok([B, NOPIN].includes(await current()));
});

test("both buyers are told to look again, with nothing about the trip in the message", async () => {
  await startTrip("me", from(PIN_A, -1));
  await getDb().execute(sql`DELETE FROM outbox`);
  await goNext("me", B);
  const sent = await rows(`SELECT payload FROM outbox`);
  assert.equal(sent.length, 1);
  const { kind, recipients, eventId, occurredAt, ...rest } = sent[0].payload;
  assert.equal(kind, "trip");
  assert.deepEqual([...recipients].sort(), ["me", `buyer-${A}`, `buyer-${B}`, "seller1"].sort());
  assert.deepEqual(rest, { type: "dispatch.event", dispatchId: null });
  await goNext("me", B);
  assert.equal((await rows(`SELECT 1 FROM outbox`)).length, 1, "nothing changed, nothing sent");
});

test("only the current buyer gets the road, asked anew after 100 m", async () => {
  process.env.OSRM_URL = "http://osrm.test:5000";
  let asked = 0;
  setOsrmFetch((async () => {
    asked++;
    return new Response(JSON.stringify({ code: "Ok", routes: [{ geometry: "abc", distance: 1000, duration: 300 }] }));
  }) as unknown as typeof fetch);
  await startTrip("me", from(PIN_A, -1));
  assert.equal(await wayFor(A, `buyer-${A}`), null, "no position yet");
  await send(A, from(PIN_A, -1));
  assert.deepEqual(await wayFor(A, `buyer-${A}`), { polyline: "abc", distanceM: 1000, durationS: 300 });
  await send(A, from(PIN_A, -0.95));
  await wayFor(A, `buyer-${A}`);
  assert.equal(asked, 1);
  await send(A, from(PIN_A, -0.85));
  await wayFor(A, `buyer-${A}`);
  assert.equal(asked, 2);
  assert.equal(await wayFor(B, `buyer-${B}`), null);
  await assignHubStaff("staff", "HCM-Q7");
  assert.equal(await wayFor(A, "staff"), null);
  await assert.rejects(() => wayFor(A, "stranger"), is(404));
  assert.equal(asked, 2);
  await goNext("me", NOPIN);
  await send(NOPIN, PIN_A);
  assert.equal(await wayFor(NOPIN, `buyer-${NOPIN}`), null, "no pin, no road");
});

test("POST /shipper/trip starts, switches and stops, and refuses the rest", async () => {
  process.env.INTERNAL_SECRET ??= "s";
  const app = new Hono().route("/", trackingRoutes);
  const post = async (body: unknown, who = "me") => {
    const r = await app.request("/shipper/trip", {
      method: "POST",
      headers: { "content-type": "application/json", "x-user-id": who, "x-internal-secret": process.env.INTERNAL_SECRET! },
      body: JSON.stringify(body),
    });
    return [r.status, ((await r.json()) as any).data?.currentOrderId];
  };
  assert.deepEqual(await post({ action: "start", ...PIN_B }), [200, B]);
  assert.deepEqual(await post({ action: "next", orderId: A }), [200, A]);
  assert.deepEqual(await post({ action: "stop" }), [200, null]);
  assert.deepEqual(await post({ action: "start", lat: 200, lng: "x" }), [200, (await current())!], "a bad position is not used");
  assert.equal((await post({ action: "next" }))[0], 400);
  assert.equal((await post({ action: "fly" }))[0], 400);
  assert.equal((await post({ action: "stop" }, "stranger"))[0], 403);
});
