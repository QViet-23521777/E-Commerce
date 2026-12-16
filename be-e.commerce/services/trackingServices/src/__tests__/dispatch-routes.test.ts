import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { giveTo, makeDriver, makeParcel, openOffer, rows } from "./helpers/dispatch";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { setAccountRoleLookup } from "../lookup/role";
import { setSellerAddressLookup } from "../lookup/seller";
import { setUserProfileLookup } from "../lookup/users";
import { applyScan, assignHubStaff, setNow } from "../services/shipments";
import { createDispatch } from "../dispatch/engine";
import { handOver } from "../dispatch/custody";
import { clearNameCache } from "../dispatch/views";
import trackingRoutes from "../routes/tracking.routes";

const app = new Hono().route("/api/tracking", trackingRoutes);
const call = async (method: string, path: string, user: string | null, body?: unknown, role?: string) => {
  const res = await app.request(`/api/tracking${path}`, {
    method,
    headers: {
      ...(user ? { "x-user-id": user } : {}),
      ...(role ? { "x-user-role": role } : {}),
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const json = (await res.json()) as any;
  return { status: res.status, data: json.data, message: json.message };
};
const STAFF = "staff";
const SORTER = "sorter";
const NEAR = { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" };
const system = { id: "system", role: "system" as const, hubId: null };
const admin = (method: string, path: string, body?: unknown) => call(method, path, "boss", body, "admin");

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
});
after(async () => {
  setSellerAddressLookup(null);
  setUserProfileLookup(null);
  setAccountRoleLookup(null);
  await teardownTestDb();
});
beforeEach(async () => {
  setGpsStore(new MemoryGpsStore());
  clearNameCache();
  setUserProfileLookup(async (id) => ({ name: `tên ${id}`, email: `${id}@test.local` }));
  setAccountRoleLookup(async () => "shipper");
  await resetTables("shipments", "hub_staff", "shippers", "outbox", "dispatch_log", "dispatches", "change_requests");
  await assignHubStaff(STAFF, "HCM-Q7");
  await assignHubStaff(SORTER, "HCM-SORT");
});
afterEach(() => setNow(null));

test("an offer for the last mile shows only the city; after accepting, the full address", async () => {
  await makeParcel("o1", NEAR);
  await makeDriver("a", "HCM-Q7", { km: 2 });
  const created = await call("POST", "/hub/dispatches", STAFF, { orderIds: ["o1"] });
  assert.equal(created.status, 201);
  assert.equal(created.data.offeredTo, "a");
  const offer = (await call("GET", "/shipper/offer", "a")).data;
  assert.deepEqual([offer.to, offer.legKind, offer.count], ["Người nhận", "last_mile", 1]);
  assert.deepEqual(offer.addresses, ["TP. Hồ Chí Minh"]);
  assert.ok(Math.abs(offer.distanceKm - 2) < 0.1);
  const ok = await call("POST", `/shipper/offers/${offer.id}/accept`, "a");
  assert.equal(ok.status, 200);
  assert.equal((await call("GET", "/shipper/offer", "a")).data, null);
  const [parcel] = (await call("GET", "/shipper/me", "a")).data.parcels;
  assert.match(parcel.address, /12 Đường Bí Mật/);
  assert.deepEqual([parcel.handedOver, parcel.actions], [false, []]);
});

test("no driver response on earlier legs contains the buyer's address, point or polyline", async () => {
  await makeParcel("o1");
  await makeDriver("a", "HCM-Q7");
  await call("POST", "/hub/dispatches", STAFF, { orderIds: ["o1"] });
  const seen: unknown[] = [];
  const ask = async (m: string, p: string) => {
    const r = await call(m, p, "a");
    assert.equal(r.status, 200, `${m} ${p} ${r.message}`);
    seen.push(r);
    return r.data;
  };
  const offer = await ask("GET", "/shipper/offer");
  await ask("POST", `/shipper/offers/${offer.id}/accept`);
  const [p] = (await ask("GET", "/shipper/me")).parcels;
  assert.deepEqual([p.from, p.address, p.actions], ["Người bán", "Quận 7, TP. Hồ Chí Minh", ["picked_up"]]);
  await ask("POST", "/shipper/orders/o1/picked-up");
  assert.deepEqual((await ask("GET", "/shipper/me")).parcels[0].actions, ["arrived"]);
  await ask("POST", "/shipper/orders/o1/arrived");
  await ask("GET", "/shipper/me");
  await ask("GET", "/shipper/log");
  assert.doesNotMatch(JSON.stringify(seen), /Bí Mật|21\.03|105\.8|polyline/);
});

test("a hub sees neither another hub's drivers nor their log, except drivers on the way to it", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7", { plate: "59X1-1", vehicleType: "Xe máy" });
  await makeDriver("idle", "HCM-Q7");
  await handOver(STAFF, await giveTo("a", ["o1"], STAFF, "HCM-Q7"));
  const mine = (await call("GET", "/hub/drivers", STAFF)).data;
  assert.deepEqual(mine.drivers.map((d: any) => d.userId).sort(), ["a", "idle"]);
  const card = mine.drivers.find((d: any) => d.userId === "a");
  assert.deepEqual(
    [card.name, card.code, card.plate, card.state, card.held, card.capacity, card.sample],
    ["tên a", "A", "59X1-1", "busy", 1, 30, false],
  );
  assert.deepEqual(card.tasks, [{ from: "Kho Quận 7", to: "Trung tâm phân loại Thủ Đức", count: 1, handedOver: true }]);
  const theirs = (await call("GET", "/hub/drivers", SORTER)).data;
  assert.deepEqual(theirs.drivers, []);
  assert.equal(theirs.incoming[0].driver.userId, "a");
  assert.equal((await call("GET", "/hub/drivers/a/log", SORTER)).status, 404);
  const log = await call("GET", "/hub/drivers/a/log", STAFF);
  assert.equal(log.status, 200);
  assert.equal(log.data[0].type, "handed_over");
  assert.equal(log.data[0].driverCode, "A");
});

test("incoming groups parcels by driver and from-hub, and shows air and sea by company and ref", async () => {
  for (const o of ["o1", "o2"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  await handOver(STAFF, await giveTo("a", ["o1", "o2"], STAFF, "HCM-Q7"));
  const [load] = (await call("GET", "/hub/drivers", SORTER)).data.incoming;
  assert.deepEqual([load.from, load.count, load.company], ["Kho Quận 7", 2, null]);
  assert.ok(Date.parse(load.eta) > Date.now());

  await applyScan({ orderId: "o1", type: "arrived_hub", actor: system });
  await assignHubStaff("north", "HN-SORT");
  const left = await call("POST", "/hub/scan", SORTER, {
    orderId: "o1",
    type: "departed_hub",
    transport: { company: "Vietnam Airlines", ref: "VN1" },
  });
  assert.equal(left.status, 200);
  const [flight] = (await call("GET", "/hub/drivers", "north")).data.incoming;
  assert.deepEqual([flight.driver, flight.company, flight.ref, flight.count], [null, "Vietnam Airlines", "VN1", 1]);
  assert.equal((await call("PATCH", "/hub/shipments/o1/transport", SORTER, { ref: "VN2" })).status, 200);
  assert.equal((await call("GET", "/hub/drivers", "north")).data.incoming[0].ref, "VN2");
});

test("the hub list says where each parcel goes next, who has it, and whether it can be dispatched", async () => {
  for (const o of ["o1", "o2"]) await makeParcel(o, { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7", { plate: "59X1-1" });
  const item = async (o: string) => (await call("GET", "/hub/me", STAFF)).data.shipments.find((s: any) => s.orderId === o);
  assert.ok(Math.abs(Date.parse((await call("GET", "/hub/me", STAFF)).data.serverNow) - Date.now()) < 5_000);
  let o1 = await item("o1");
  assert.deepEqual(o1.nextLeg, { from: "Kho Quận 7", to: "Trung tâm phân loại Thủ Đức", mode: "road" });
  assert.deepEqual([o1.dispatchable, o1.carrier, o1.dispatch], [true, null, null]);
  const d = await createDispatch(STAFF, ["o1"]);
  o1 = await item("o1");
  assert.deepEqual([o1.dispatchable, o1.dispatch.id, o1.dispatch.offeredTo], [false, d.id, "a"]);
  assert.equal((await call("POST", `/shipper/offers/${(await openOffer(d.id))!.id}/accept`, "a")).status, 200);
  o1 = await item("o1");
  assert.deepEqual(o1.carrier, { userId: "a", code: "A", plate: "59X1-1" });
  assert.equal(o1.dispatch.status, "accepted");
  assert.equal((await item("o2")).dispatchable, true);
  const part = await call("POST", `/hub/dispatches/${d.id}/handover`, STAFF, { orderIds: ["o1"] });
  assert.deepEqual(part.data, { done: ["o1"], failed: [] });
});

test("drivers still list with null names when user-service is down", async () => {
  setUserProfileLookup(async () => null);
  await makeDriver("a", "HCM-Q7");
  const r = await call("GET", "/hub/drivers", STAFF);
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.drivers[0].name, r.data.drivers[0].email, r.data.drivers[0].code], [null, null, "A"]);
});

test("an offer carries serverNow and expiresAt, and is gone once expired", async () => {
  let clock = Date.parse("2026-12-16T10:00:00Z");
  setNow(() => new Date(clock));
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7");
  await createDispatch(STAFF, ["o1"]);
  const { data } = await call("GET", "/shipper/offer", "a");
  assert.deepEqual([data.serverNow, data.expiresAt], ["2026-12-16T10:00:00.000Z", "2026-12-16T10:05:00.000Z"]);
  clock += 300_000;
  assert.equal((await call("GET", "/shipper/offer", "a")).data, null);
});

test("admin sees every driver, the open legs and the log", async () => {
  await makeParcel("o1", { atHub: "HCM-Q7" });
  await makeDriver("a", "HCM-Q7", { autoAccept: true });
  await makeDriver("b", "DNAI", { onDuty: false });
  await handOver(STAFF, await giveTo("a", ["o1"], STAFF, "HCM-Q7"));
  const drivers = (await admin("GET", "/admin/drivers")).data;
  assert.deepEqual(drivers.map((d: any) => [d.userId, d.hubCode, d.state, d.sample]).sort(), [["a", "HCM-Q7", "busy", true], ["b", "DNAI", "off", false]]);
  const legs = (await admin("GET", "/admin/legs")).data;
  assert.equal(legs.length, 1);
  assert.deepEqual([legs[0].orderId, legs[0].from, legs[0].driver.code, legs[0].status], ["o1", "Kho Quận 7", "A", "in_transit"]);
  const log = (await admin("GET", "/admin/log")).data;
  assert.equal(log[0].type, "handed_over");
  assert.equal(log[0].hubName, "Kho Quận 7");
});

test("admin, hub and shipper routes refuse everyone else", async () => {
  await makeDriver("a", "HCM-Q7");
  for (const p of ["/admin/drivers", "/admin/legs", "/admin/log"]) {
    assert.equal((await call("GET", p, "a", undefined, "shipper")).status, 403, p);
    assert.equal((await call("GET", p, null)).status, 401, p);
  }
  for (const [m, p] of [["GET", "/hub/drivers"], ["GET", "/hub/drivers/a/log"], ["POST", "/hub/dispatches"]] as const) {
    assert.equal((await call(m, p, "a", m === "POST" ? { orderIds: ["x"] } : undefined)).status, 403, p);
  }
  for (const [m, p, b] of [
    ["GET", "/shipper/me", undefined],
    ["GET", "/shipper/offer", undefined],
    ["GET", "/shipper/log", undefined],
    ["PUT", "/shipper/duty", { on: true }],
    ["PATCH", "/shipper/profile", { plate: "X" }],
    ["POST", "/shipper/location", { lat: 1, lng: 1 }],
  ] as const) {
    assert.equal((await call(m, p, STAFF, b)).status, 403, p);
  }
});

test("duty and profile answer with the driver's card", async () => {
  await makeDriver("a", "HCM-Q7", { onDuty: false });
  assert.equal((await call("PUT", "/shipper/duty", "a", { on: true })).data.state, "free");
  const card = (await call("PATCH", "/shipper/profile", "a", { plate: "59x1-9" })).data;
  assert.equal(card.plate, "59X1-9");
  assert.equal((await call("POST", "/shipper/location", "a", { lat: 10.7, lng: 106.7 })).status, 200);
  assert.equal((await call("GET", "/shipper/me", "a")).data.profile.code, "A");
});

test("bad bodies are 400, not 500", async () => {
  await makeDriver("a", "HCM-Q7");
  for (const [m, p, user, body] of [
    ["POST", "/hub/dispatches", STAFF, "{"],
    ["POST", "/hub/dispatches", STAFF, { orderIds: "o1" }],
    ["POST", "/hub/dispatches", STAFF, { orderIds: [1] }],
    ["POST", "/hub/dispatches", STAFF, { orderIds: ["o1"], driverId: 5 }],
    ["POST", "/hub/dispatches/not-a-uuid/handover", STAFF, { orderIds: "o1" }],
    ["POST", "/hub/scans", STAFF, { orderIds: ["o1"], type: "teleported" }],
    ["POST", "/hub/scans", STAFF, { orderIds: "o1", type: "arrived_hub" }],
    ["POST", "/shipper/parcels", "a", { orderIds: ["o1"], action: "eaten" }],
    ["POST", "/shipper/parcels", "a", { orderIds: Array.from({ length: 201 }, (_, i) => `o${i}`), action: "arrived" }],
    ["PUT", "/shipper/duty", "a", { on: "yes" }],
    ["PATCH", "/shipper/profile", "a", { plate: 5 }],
    ["POST", "/shipper/location", "a", { lat: "1" }],
    ["POST", "/hub/scan", STAFF, { orderId: "o1", type: "departed_hub", transport: "x" }],
  ] as const) {
    const r = await call(m, p, user, body);
    assert.equal(r.status, 400, `${m} ${p} ${JSON.stringify(body)} → ${r.status} ${r.message}`);
  }
  for (const body of [{ hubCode: "HCM-Q7", capacity: 0 }, { hubCode: "HCM-Q7", capacity: 1001 }, { hubCode: "HCM-Q7", capacity: 1.5 }, { hubCode: "HCM-Q7", kind: "bus" }]) {
    assert.equal((await admin("PUT", "/admin/shippers/a", body)).status, 400, JSON.stringify(body));
  }
});

test("an id that is not a uuid is 404 or 409, never a database error", async () => {
  await makeDriver("a", "HCM-Q7");
  assert.equal((await call("POST", "/hub/dispatches/nope/cancel", STAFF, {})).status, 404);
  assert.equal((await call("POST", "/hub/dispatches/nope/retry", STAFF, {})).status, 404);
  assert.equal((await call("POST", "/hub/dispatches/nope/handover", STAFF, {})).status, 404);
  assert.equal((await call("POST", "/shipper/offers/nope/accept", "a")).status, 409);
  assert.equal((await call("POST", "/shipper/offers/nope/decline", "a")).status, 409);
});

test("PUT /admin/shippers with only hubCode still works, and takes kind and capacity", async () => {
  assert.equal((await admin("PUT", "/admin/shippers/n1", { hubCode: "DNAI" })).status, 200);
  assert.equal((await admin("PUT", "/admin/shippers/n2", { hubCode: "DNAI", kind: "truck", capacity: 80 })).status, 200);
  assert.deepEqual(
    (await rows(`SELECT user_id, kind, capacity FROM shippers ORDER BY 1`)).map((r) => Object.values(r)),
    [["n1", "shipper", 30], ["n2", "truck", 80]],
  );
});

test("collecting many parcels from one shop asks for its address once", async () => {
  for (const o of ["o1", "o2", "o3"]) await makeParcel(o);
  await giveTo("a", ["o1", "o2", "o3"], STAFF, "HCM-Q7");
  let asked = 0;
  setSellerAddressLookup(async () => {
    asked++;
    return "Shop 1";
  });
  const { parcels } = (await call("GET", "/shipper/me", "a")).data;
  assert.deepEqual(parcels.map((p: any) => p.address), ["Shop 1", "Shop 1", "Shop 1"]);
  assert.equal(asked, 1);
});
