import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { giveTo, load, makeDriver, makeParcel, rows } from "./helpers/dispatch";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { setSellerAddressLookup } from "../lookup/seller";
import { setUserProfileLookup } from "../lookup/users";
import { ScanError, assignHubStaff, setNow } from "../services/shipments";
import { createRequest, decideRequest, listRequests, withdrawRequest } from "../dispatch/requests";
import { areasOf } from "../dispatch/areas";
import { handOver } from "../dispatch/custody";
import trackingRoutes from "../routes/tracking.routes";

const is = (status: number, message?: string) => (e: any) => {
  assert.ok(e instanceof ScanError, String(e?.stack ?? e));
  assert.equal(e.status, status, e.message);
  if (message) assert.equal(e.message, message);
  return true;
};
const WHY = "Tôi vừa đổi sang xe lớn hơn";
const DAY = 86_400_000;
let clock = 0;
const driver = async () => (await rows(`SELECT * FROM shippers WHERE user_id = 'a'`))[0];
const logs = async (type: string) => rows(`SELECT * FROM dispatch_log WHERE type = '${type}'`);

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
});
after(async () => {
  setSellerAddressLookup(null);
  setUserProfileLookup(null);
  await teardownTestDb();
});
beforeEach(async () => {
  clock = Date.parse("2026-12-16T10:00:00Z");
  setNow(() => new Date(clock));
  setGpsStore(new MemoryGpsStore());
  setUserProfileLookup(async () => null);
  await resetTables("shipments", "hub_staff", "shippers", "outbox", "dispatch_log", "dispatches", "change_requests");
  await makeDriver("a", "HCM-Q7");
});
afterEach(() => setNow(null));

test("reason under 20 characters after trimming is 400", async () => {
  await assert.rejects(() => createRequest("a", { type: "capacity", value: 50, reason: `   ${"x".repeat(19)}   ` }), is(400));
  await assert.rejects(() => createRequest("a", { type: "capacity", value: 50, reason: "x".repeat(501) }), is(400));
  const r = await createRequest("a", { type: "capacity", value: 50, reason: ` ${WHY} ` });
  assert.deepEqual([r.from, r.to, r.reason, r.status, r.driverCode], ["30", "50", WHY, "pending", "A"]);
  assert.equal((await logs("request_created")).length, 1);
});

test("one pending at a time (409), two per 30 days (429), withdrawn ones do not count", async () => {
  const ask = (value: number) => createRequest("a", { type: "capacity", value, reason: WHY });
  const first = await ask(40);
  await assert.rejects(() => ask(41), is(409));
  await withdrawRequest("a", first.id);
  for (const v of [42, 43]) await decideRequest("boss", (await ask(v)).id, false, "Chưa đủ giấy tờ xe");
  await assert.rejects(() => ask(44), is(429));
  clock += 30 * DAY + 1;
  await ask(45);
});

test("two requests sent at once leave one pending", async () => {
  const r = await Promise.allSettled([1, 2].map((i) => createRequest("a", { type: "capacity", value: 40 + i, reason: WHY })));
  assert.deepEqual(r.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
  is(409)((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason);
});

test("asking for the current value, or an impossible one, is 400", async () => {
  for (const r of [
    { type: "capacity", value: 30 },
    { type: "capacity", value: 0 },
    { type: "capacity", value: 1001 },
    { type: "capacity", value: "50" },
    { type: "kind", value: "shipper" },
    { type: "kind", value: "bus" },
    { type: "plate", value: "X" },
  ] as any[]) {
    await assert.rejects(() => createRequest("a", { ...r, reason: WHY }), is(400), JSON.stringify(r));
  }
});

test("approve applies the change and logs it; reject needs a note", async () => {
  const r = await createRequest("a", { type: "capacity", value: 50, reason: WHY });
  await assert.rejects(() => decideRequest("boss", r.id, false, "  "), is(400));
  const done = await decideRequest("boss", r.id, true);
  assert.equal(done.status, "approved");
  assert.equal((await driver()).capacity, 50);
  const [log] = await logs("request_approved");
  assert.deepEqual([log.driver_id, log.data.from, log.data.to], ["a", "30", "50"]);
  const next = await createRequest("a", { type: "capacity", value: 60, reason: WHY });
  const no = await decideRequest("boss", next.id, false, "Xe này chỉ chở được 50 kiện");
  assert.deepEqual([no.status, no.decisionNote], ["rejected", "Xe này chỉ chở được 50 kiện"]);
  assert.equal((await driver()).capacity, 50);
  assert.equal((await logs("request_rejected")).length, 1);
});

test("kind to truck is 409 while the driver holds a last-mile parcel", async () => {
  await assignHubStaff("staff", "HCM-Q7");
  await makeParcel("o1", { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" });
  await giveTo("a", ["o1"], "staff", "HCM-Q7");
  const r = await createRequest("a", { type: "kind", value: "truck", reason: WHY });
  await assert.rejects(() => decideRequest("boss", r.id, true), is(409));
  assert.equal((await listRequests({ status: "pending" })).length, 1);
});

test("capacity below what the driver holds is 409", async () => {
  const r = await createRequest("a", { type: "capacity", value: 3, reason: WHY });
  await load("a", 5);
  await assert.rejects(() => decideRequest("boss", r.id, true), is(409));
  assert.equal((await driver()).capacity, 30);
});

test("two admins deciding at once: one wins, the other gets 409", async () => {
  const r = await createRequest("a", { type: "capacity", value: 50, reason: WHY });
  const both = await Promise.allSettled([decideRequest("x", r.id, true), decideRequest("y", r.id, false, "Không đồng ý")]);
  assert.deepEqual(both.map((b) => b.status).sort(), ["fulfilled", "rejected"]);
  is(409)((both.find((b) => b.status === "rejected") as PromiseRejectedResult).reason);
  assert.equal((await logs("request_approved")).length + (await logs("request_rejected")).length, 1);
  const decided = (await listRequests({}))[0].status;
  assert.equal((await driver()).capacity, decided === "approved" ? 50 : 30);
});

test("approving kind keeps the code the driver chose and the current capacity", async () => {
  await rows(`UPDATE shippers SET code = 'NV7'`);
  const r = await createRequest("a", { type: "kind", value: "truck", reason: WHY });
  await decideRequest("boss", r.id, true);
  const d = await driver();
  assert.deepEqual([d.kind, d.code, d.capacity], ["truck", "NV7", 30]);
});

test("a driver cannot withdraw someone else's or a decided request", async () => {
  await makeDriver("b", "HCM-Q7");
  const r = await createRequest("a", { type: "capacity", value: 50, reason: WHY });
  await assert.rejects(() => withdrawRequest("b", r.id), is(404));
  await decideRequest("boss", r.id, true);
  await assert.rejects(() => withdrawRequest("a", r.id), is(409));
});

test("a request of a driver who left can only be rejected", async () => {
  const r = await createRequest("a", { type: "capacity", value: 50, reason: WHY });
  await rows(`DELETE FROM shippers`);
  await assert.rejects(() => decideRequest("boss", r.id, true), is(409));
  assert.equal((await decideRequest("boss", r.id, false, "Đã nghỉ việc")).status, "rejected");
});

test("over HTTP: drivers see only their own, admins filter by status", async () => {
  const app = new Hono().route("/api/tracking", trackingRoutes);
  const call = async (method: string, path: string, user: string, role: string, body?: unknown) => {
    const res = await app.request(`/api/tracking${path}`, {
      method,
      headers: { "x-user-id": user, "x-user-role": role, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: ((await res.json()) as any).data };
  };
  await makeDriver("b", "HCM-Q7");
  const made = await call("POST", "/shipper/requests", "a", "shipper", { type: "capacity", value: 50, reason: WHY });
  assert.equal(made.status, 201);
  assert.equal((await call("GET", "/shipper/requests", "b", "shipper")).data.length, 0);
  assert.equal((await call("GET", "/shipper/requests", "a", "shipper")).data.length, 1);
  assert.equal((await call("GET", "/admin/requests", "a", "shipper")).status, 403);
  assert.equal((await call("POST", `/admin/requests/${made.data.id}/approve`, "a", "shipper", {})).status, 403);
  assert.equal((await call("GET", "/admin/requests?status=pending", "boss", "admin")).data.length, 1);
  assert.equal((await call("GET", "/admin/requests?status=bogus", "boss", "admin")).status, 400);
  assert.equal((await call("POST", `/admin/requests/${made.data.id}/reject`, "boss", "admin", {})).status, 400);
  assert.equal((await call("POST", "/admin/requests/nope/approve", "boss", "admin", {})).status, 404);
  assert.equal((await call("POST", `/admin/requests/${made.data.id}/approve`, "boss", "admin", {})).status, 200);
  assert.equal((await call("GET", "/admin/requests?status=pending", "boss", "admin")).data.length, 0);
  assert.equal((await call("POST", `/shipper/requests/${made.data.id}/withdraw`, "a", "shipper", {})).status, 409);
});

const move = (value: string, id = "a") => createRequest(id, { type: "hub", value, reason: WHY });
const codes = async (id = "a") => (await areasOf(id)).options.map((o) => o.code);
const hubOf = async (id = "a") => (await rows(`SELECT h.code FROM shippers s JOIN hubs h ON h.id = s.hub_id WHERE s.user_id = '${id}'`))[0].code;

test("a driver with nothing to finish may ask for any other delivery hub", async () => {
  const a = await areasOf("a");
  assert.deepEqual([a.held, a.blocked, a.lastShipper], [0, null, true]);
  assert.ok(a.options.some((o) => o.code === "BD") && !a.options.some((o) => o.code === "HCM-Q7" || o.code === "HCM-SORT"));
  await makeDriver("b", "HCM-Q7");
  assert.equal((await areasOf("a")).lastShipper, false);
  await assert.rejects(() => areasOf("nobody"), is(403));
  await assert.rejects(() => move("HCM-Q7"), is(400));
  await assert.rejects(() => move("HCM-SORT"), is(409, "Không chuyển sang kho này được"));
  await assert.rejects(() => move("XX"), is(409));
});

test("parcels all going to one area leave only that area; two areas leave none", async () => {
  await load("a", 2, "BD");
  assert.deepEqual(await codes(), ["BD"]);
  await assert.rejects(() => move("CT"), is(409, "Còn 2 kiện chưa giao xong nên chưa chuyển sang kho này được"));
  await load("a", 1, "CT");
  assert.deepEqual([await codes(), (await areasOf("a")).blocked], [[], "several_areas"]);
});

test("a buyer's parcel counts in the area nearest their door", async () => {
  await assignHubStaff("staff", "HCM-Q7");
  await makeParcel("o1", { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" });
  await rows("UPDATE shipments SET dest_lat = 10.74, dest_lng = 106.72");
  await giveTo("a", ["o1"], "staff", "HCM-Q7");
  assert.equal((await areasOf("a")).blocked, "own_area");
  await rows("UPDATE shipments SET dest_lat = 10.96, dest_lng = 106.84");
  assert.deepEqual(await codes(), ["DNAI"]);
});

test("approving a move keeps the parcels, withdraws open offers and tells both hubs", async () => {
  await assignHubStaff("staff", "HCM-Q7");
  await makeParcel("o1", { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" });
  await rows("UPDATE shipments SET dest_lat = 10.96, dest_lng = 106.84");
  const load1 = await giveTo("a", ["o1"], "staff", "HCM-Q7");
  const r = await move("DNAI");
  assert.deepEqual([r.type, r.from, r.to], ["hub", "Kho Quận 7", "Kho Đồng Nai"]);
  assert.deepEqual([r.impact!.from.shippers, r.impact!.from.noShipper, r.impact!.to.shippers, r.impact!.to.noShipper], [0, true, 1, false]);
  const done = await decideRequest("boss", r.id, true);
  assert.deepEqual([done.status, done.impact, await hubOf()], ["approved", null, "DNAI"]);
  const [log] = await logs("request_approved");
  assert.deepEqual([log.data.from, log.data.to], ["Kho Quận 7", "Kho Đồng Nai"]);
  assert.equal((await logs("driver_assigned")).length, 1);
  await handOver("staff", load1);
  assert.equal((await rows("SELECT status FROM shipments WHERE order_id = 'o1'"))[0].status, "out_for_delivery");
});

test("the rule is checked again when the admin approves", async () => {
  const r = await move("BD");
  await load("a", 1, "CT");
  await assert.rejects(() => decideRequest("boss", r.id, true), is(409));
  assert.equal(await hubOf(), "HCM-Q7");
  assert.equal((await decideRequest("boss", r.id, false, "Còn hàng đi Cần Thơ")).status, "rejected");
  assert.equal((await logs("request_rejected"))[0].data.to, "Kho Bình Dương");
});

test("moves have their own two per 30 days", async () => {
  for (const v of [40, 41]) await decideRequest("boss", (await createRequest("a", { type: "capacity", value: v, reason: WHY })).id, true);
  for (const h of ["BD", "CT"]) await decideRequest("boss", (await move(h)).id, true);
  await assert.rejects(() => move("DN"), is(429));
  await assert.rejects(() => createRequest("a", { type: "capacity", value: 50, reason: WHY }), is(429));
});
