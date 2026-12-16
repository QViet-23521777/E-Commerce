import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { setupTestDb, resetTables, teardownTestDb } from "./helpers/db";
import { setSellerAddressLookup } from "../lookup/seller";
import { accountRole, setAccountRoleLookup } from "../lookup/role";
import { setUserProfileLookup } from "../lookup/users";
import { ScanError, assignHubStaff, createShipmentForOrder } from "../services/shipments";
import { assignShipper } from "../services/shippers";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import trackingRoutes from "../routes/tracking.routes";

const app = new Hono().route("/api/tracking", trackingRoutes);
const get = (path: string, headers: Record<string, string> = {}) =>
  app.request(`/api/tracking${path}`, { headers });

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
});
after(async () => {
  setAccountRoleLookup(null);
  setSellerAddressLookup(null);
  await teardownTestDb();
});
beforeEach(async () => {
  setSellerAddressLookup(async () => "Quận 7, TP. Hồ Chí Minh");
  setGpsStore(new MemoryGpsStore());
  await resetTables("shipments", "hub_staff", "shippers", "outbox");
  await createShipmentForOrder({
    eventId: "e1",
    type: "order.processing",
    orderId: "o1",
    buyerId: "buyer1",
    sellerIds: ["seller1"],
    shipping: { fullName: "A", phone: "1", line1: "x", city: "Hà Nội" },
    occurredAt: new Date().toISOString(),
  });
});

test("GET /orders/:id: 401 without user, 404 for a stranger, 200 for the buyer", async () => {
  assert.equal((await get("/orders/o1")).status, 401);
  assert.equal((await get("/orders/o1", { "x-user-id": "stranger" })).status, 404);
  const ok = await get("/orders/o1", { "x-user-id": "buyer1" });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.success, true);
  assert.equal(body.data.orderId, "o1");
});

test("GET /hub/me: 403 for non-staff, 200 for staff", async () => {
  assert.equal((await get("/hub/me", { "x-user-id": "u1" })).status, 403);
  await assignHubStaff("u1", "HCM-Q7");
  const r = await get("/hub/me", { "x-user-id": "u1" });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).data.hub.code, "HCM-Q7");
  await assignShipper("s1", "HCM-Q7");
  const withShippers = await get("/hub/me", { "x-user-id": "u1" });
  assert.deepEqual((await withShippers.json()).data.shippers, ["s1"]);
});

test("GET /hub/me names each shipper; an unknown account keeps a null name", async () => {
  setUserProfileLookup(async (id) =>
    id === "s1" ? { name: "test shipper", email: "shipper@test.local" } : null,
  );
  try {
    await assignHubStaff("u1", "HCM-Q7");
    await assignShipper("s1", "HCM-Q7");
    await assignShipper("s2", "HCM-Q7");
    const r = await get("/hub/me", { "x-user-id": "u1" });
    const body = await r.json();
    assert.deepEqual(body.data.shippers, ["s1", "s2"]);
    assert.deepEqual(body.data.shipperProfiles, [
      { userId: "s1", name: "test shipper", email: "shipper@test.local" },
      { userId: "s2", name: null, email: null },
    ]);
  } finally {
    setUserProfileLookup(null);
  }
});

test("POST /hub/scan maps ScanError to its status", async () => {
  const post = (uid: string, body: unknown) =>
    app.request("/api/tracking/hub/scan", {
      method: "POST",
      headers: { "x-user-id": uid, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.equal((await post("u1", { orderId: "o1", type: "picked_up" })).status, 403);
  await assignHubStaff("u1", "HCM-Q7");
  assert.equal((await post("u1", { orderId: "o1", type: "delivered" })).status, 409);
  assert.equal((await post("u1", { orderId: "o1", type: "bogus" })).status, 400);
  for (const shipperId of ["", 42, null, "x".repeat(129)]) {
    assert.equal((await post("u1", { orderId: "o1", type: "picked_up", shipperId })).status, 400);
  }
  const ok = await post("u1", { orderId: "o1", type: "picked_up" });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).data.status, "picked_up");
});

test("admin hub-staff routes: 403 for role user, 200 for admin", async () => {
  setAccountRoleLookup(async () => "hub_staff");
  const put = (role: string, body: unknown = { hubCode: "HCM-Q7" }) =>
    app.request("/api/tracking/admin/hub-staff/u1", {
      method: "PUT",
      headers: { "x-user-id": "boss", "x-user-role": role, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.equal((await put("user")).status, 403);
  assert.equal((await put("admin")).status, 200);
  assert.equal((await put("admin", { hubCode: "NOPE" })).status, 404);
  const hubs = await get("/admin/hubs", { "x-user-id": "boss", "x-user-role": "superadmin" });
  assert.equal(hubs.status, 200);
  assert.equal((await hubs.json()).data.length, 22);
  const del = await app.request("/api/tracking/admin/hub-staff/u1", {
    method: "DELETE",
    headers: { "x-user-id": "boss", "x-user-role": "admin" },
  });
  assert.equal(del.status, 200);
});

const send = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(`/api/tracking${path}`, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

test("GET /shipper/me: 403 for a non-shipper, 200 for a shipper", async () => {
  assert.equal((await get("/shipper/me", { "x-user-id": "u1" })).status, 403);
  await assignShipper("u1", "HN-CG");
  const r = await get("/shipper/me", { "x-user-id": "u1" });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.data.hub.code, "HN-CG");
  assert.deepEqual(body.data.jobs, []);
});

test("admin shipper routes: 403 for role user, 200 for admin", async () => {
  setAccountRoleLookup(async () => "shipper");
  const put = (role: string, body: unknown = { hubCode: "HN-CG" }) =>
    send("PUT", "/admin/shippers/u1", { "x-user-id": "boss", "x-user-role": role }, body);
  assert.equal((await put("user")).status, 403);
  assert.equal((await put("admin")).status, 200);
  assert.equal((await put("admin", {})).status, 400);
  assert.equal((await put("admin", { hubCode: "NOPE" })).status, 404);
  assert.equal((await get("/shipper/me", { "x-user-id": "u1" })).status, 200);
  const del = await send("DELETE", "/admin/shippers/u1", { "x-user-id": "boss", "x-user-role": "user" });
  assert.equal(del.status, 403);
  const ok = await send("DELETE", "/admin/shippers/u1", { "x-user-id": "boss", "x-user-role": "admin" });
  assert.equal(ok.status, 200);
  assert.equal((await get("/shipper/me", { "x-user-id": "u1" })).status, 403);
});

test("GET /admin/staff lists every hub staff and shipper with their hub; admin only", async () => {
  assert.equal((await get("/admin/staff", { "x-user-id": "boss", "x-user-role": "user" })).status, 403);
  const empty = await get("/admin/staff", { "x-user-id": "boss", "x-user-role": "admin" });
  assert.equal(empty.status, 200);
  assert.deepEqual((await empty.json()).data, []);

  await assignHubStaff("u1", "HCM-Q7");
  await assignShipper("s1", "HN-CG");
  const r = await get("/admin/staff", { "x-user-id": "boss", "x-user-role": "superadmin" });
  const data = (await r.json()).data as { userId: string; role: string; hubCode: string; hubName: string }[];
  assert.deepEqual(
    data.map(({ userId, role, hubCode }) => ({ userId, role, hubCode })),
    [
      { userId: "u1", role: "hub_staff", hubCode: "HCM-Q7" },
      { userId: "s1", role: "shipper", hubCode: "HN-CG" },
    ],
  );
  assert.ok(data.every((d) => typeof d.hubName === "string" && d.hubName.length > 0));
});

test("shipper location and complete: 403 for a stranger, 400 for a bad body", async () => {
  const loc = (uid: string, body: unknown) => send("POST", "/shipper/orders/o1/location", { "x-user-id": uid }, body);
  assert.equal((await loc("stranger", { lat: 21, lng: 105 })).status, 403);
  assert.equal((await loc("stranger", { lat: 200, lng: 105 })).status, 400);
  assert.equal((await loc("stranger", null)).status, 400);
  const done = (body: unknown) => send("POST", "/shipper/orders/o1/complete", { "x-user-id": "stranger" }, body);
  assert.equal((await done({ result: "delivered" })).status, 403);
  assert.equal((await done({ result: "lost" })).status, 400);
});

const ADMIN = { "x-user-id": "boss", "x-user-role": "admin" };
const staffRows = async () => (await (await get("/admin/staff", ADMIN)).json()).data;

test("a hub only takes accounts with the matching role", async () => {
  setAccountRoleLookup(async (id) => (id.startsWith("kho") ? "hub_staff" : id.startsWith("ship") ? "shipper" : "user"));
  const put = (table: string, id: string, hubCode = "HCM-Q7") =>
    send("PUT", `/admin/${table}/${id}`, ADMIN, { hubCode });
  assert.equal((await put("hub-staff", "kho1")).status, 200);
  assert.equal((await put("shippers", "ship1")).status, 200);
  const before = await staffRows();
  assert.equal(before.length, 2);

  for (const [table, id] of [
    ["hub-staff", "ship1"],
    ["shippers", "kho1"],
    ["hub-staff", "buyer1"],
    ["shippers", "buyer1"],
  ]) {
    const res = await put(table, id, "HN-CG");
    assert.equal(res.status, 409, `${table} ${id}`);
    assert.equal((await res.json()).message, "Tài khoản không đúng vai trò để gán");
  }
  assert.deepEqual(await staffRows(), before);
});

test("assigning an unknown account is 404; no answer about the role is 503; neither writes", async () => {
  for (const [lookup, status, message] of [
    [async () => null, 404, "Không tìm thấy tài khoản"],
    [
      async () => {
        throw new ScanError(503, "Chưa kiểm tra được tài khoản, hãy thử lại");
      },
      503,
      "Chưa kiểm tra được tài khoản, hãy thử lại",
    ],
  ] as const) {
    setAccountRoleLookup(lookup);
    for (const table of ["hub-staff", "shippers"]) {
      const res = await send("PUT", `/admin/${table}/u1`, ADMIN, { hubCode: "HCM-Q7" });
      assert.equal(res.status, status);
      assert.equal((await res.json()).message, message);
    }
  }
  assert.deepEqual(await staffRows(), []);
});

test("an account whose role no longer matches can still be removed", async () => {
  await assignHubStaff("u1", "HCM-Q7");
  setAccountRoleLookup(async () => "user");
  assert.equal((await send("DELETE", "/admin/hub-staff/u1", ADMIN)).status, 200);
  assert.deepEqual(await staffRows(), []);
});

test("accountRole asks user-service and never guesses when it fails", async () => {
  setAccountRoleLookup(null);
  const realFetch = globalThis.fetch;
  process.env.INTERNAL_SECRET = "test-secret";
  process.env.USER_SERVICE_URL = "http://user-service";
  const calls: string[] = [];
  const answer = (fn: () => Response) => {
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      calls.push(`${url} ${new Headers(init?.headers).get("x-internal-secret")}`);
      return fn();
    }) as typeof fetch;
  };
  try {
    answer(() => Response.json({ success: true, data: { role: "shipper" } }));
    assert.equal(await accountRole("a/b"), "shipper");
    assert.deepEqual(calls, ["http://user-service/internal/users/a%2Fb/role test-secret"]);
    answer(() => Response.json({ success: false }, { status: 404 }));
    assert.equal(await accountRole("u1"), null);
    for (const broken of [
      () => Response.json({}, { status: 500 }),
      () => Response.json({ success: true }),
      () => {
        throw new TypeError("fetch failed");
      },
    ]) {
      answer(broken);
      await assert.rejects(accountRole("u1"), { status: 503, message: "Chưa kiểm tra được tài khoản, hãy thử lại" });
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});
