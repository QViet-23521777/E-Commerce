import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import { createApp } from "../app";
import { openapiSpec } from "../openapi";

const T = "http://tracking-service/api/tracking";
/** Every dispatch route: who may call it, and where it goes. */
const ROUTES: [role: "hub_staff" | "shipper" | "admin", method: string, path: string, upstream: string][] = [
  ["hub_staff", "GET", "/api/hub/drivers", "/hub/drivers"],
  ["hub_staff", "GET", "/api/hub/drivers/u-1/log", "/hub/drivers/u-1/log"],
  ["hub_staff", "POST", "/api/hub/drivers/u-1/ask", "/hub/drivers/u-1/ask"],
  ["hub_staff", "POST", "/api/hub/dispatches", "/hub/dispatches"],
  ["hub_staff", "POST", "/api/hub/dispatches/d1/cancel", "/hub/dispatches/d1/cancel"],
  ["hub_staff", "POST", "/api/hub/dispatches/d1/retry", "/hub/dispatches/d1/retry"],
  ["hub_staff", "POST", "/api/hub/dispatches/d1/handover", "/hub/dispatches/d1/handover"],
  ["hub_staff", "PATCH", "/api/hub/shipments/o1/transport", "/hub/shipments/o1/transport"],
  ["hub_staff", "POST", "/api/hub/scans", "/hub/scans"],
  ["shipper", "POST", "/api/shipper/parcels", "/shipper/parcels"],
  ["shipper", "PUT", "/api/shipper/duty", "/shipper/duty"],
  ["shipper", "PATCH", "/api/shipper/profile", "/shipper/profile"],
  ["shipper", "POST", "/api/shipper/location", "/shipper/location"],
  ["shipper", "POST", "/api/shipper/route", "/shipper/route"],
  ["shipper", "POST", "/api/shipper/trip", "/shipper/trip"],
  ["shipper", "GET", "/api/shipper/offer", "/shipper/offer"],
  ["shipper", "POST", "/api/shipper/offers/f1/accept", "/shipper/offers/f1/accept"],
  ["shipper", "POST", "/api/shipper/offers/f1/decline", "/shipper/offers/f1/decline"],
  ["shipper", "POST", "/api/shipper/orders/o1/picked-up", "/shipper/orders/o1/picked-up"],
  ["shipper", "POST", "/api/shipper/orders/o1/arrived", "/shipper/orders/o1/arrived"],
  ["shipper", "GET", "/api/shipper/log", "/shipper/log"],
  ...["hub", "shipper"].flatMap((p): typeof ROUTES => {
    const role = p === "hub" ? "hub_staff" : "shipper";
    return [
      [role, "GET", `/api/${p}/chats`, `/${p}/chats`],
      [role, "POST", `/api/${p}/chats`, `/${p}/chats`],
      [role, "GET", `/api/${p}/chats/r1`, `/${p}/chats/r1`],
      [role, "POST", `/api/${p}/chats/r1/messages`, `/${p}/chats/r1/messages`],
      [role, "POST", `/api/${p}/chats/r1/read`, `/${p}/chats/r1/read`],
    ];
  }),
  ["shipper", "GET", "/api/shipper/areas", "/shipper/areas"],
  ["shipper", "GET", "/api/shipper/requests", "/shipper/requests"],
  ["shipper", "POST", "/api/shipper/requests", "/shipper/requests"],
  ["shipper", "POST", "/api/shipper/requests/r1/withdraw", "/shipper/requests/r1/withdraw"],
  ["admin", "GET", "/api/tracking/admin/drivers", "/admin/drivers"],
  ["admin", "GET", "/api/tracking/admin/legs", "/admin/legs"],
  ["admin", "GET", "/api/tracking/admin/log", "/admin/log"],
  ["admin", "GET", "/api/tracking/admin/staffing", "/admin/staffing"],
  ["admin", "GET", "/api/tracking/admin/requests?status=pending", "/admin/requests?status=pending"],
  ["admin", "POST", "/api/tracking/admin/requests/r1/approve", "/admin/requests/r1/approve"],
  ["admin", "POST", "/api/tracking/admin/requests/r1/reject", "/admin/requests/r1/reject"],
];

process.env.JWT_SECRET = "test_secret";
process.env.INTERNAL_SECRET = "internal_secret";
process.env.ADMIN_IP_WHITELIST_ENABLED = "false"; // has its own tests
process.env.TRACKING_SERVICE_URL = "http://tracking-service";

const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
const originalFetch = globalThis.fetch;
test.before(() => {
  globalThis.fetch = (async (input: any, init: any) => {
    calls.push({ url: String(input), method: init?.method, headers: init?.headers ?? {}, body: init?.body });
    return new Response('{"success":true}', { headers: { "content-type": "application/json" } });
  }) as any;
});
test.after(() => {
  globalThis.fetch = originalFetch;
});

const app = createApp();
let ip = 0;
/** One address per table row, so the general rate limit never decides a test. */
const call = async (method: string, path: string, role: string | null, remoteAddress: string) => {
  calls.length = 0;
  const token = role && jwt.sign({ userId: `${role}_1`, email: "a@b.c", role }, "test_secret");
  const res = await app.request(
    path,
    {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
      ...(method === "GET" ? {} : { body: '{"x":1}' }),
    },
    { incoming: { socket: { remoteAddress } } },
  );
  return { status: res.status, calls: [...calls] };
};

for (const [role, method, path, upstream] of ROUTES) {
  test(`${method} ${path} reaches tracking for ${role} only`, async () => {
    const from = `10.0.1.${++ip}`;
    const ok = await call(method, path, role, from);
    assert.equal(ok.status, 200);
    assert.equal(`${ok.calls[0].method} ${ok.calls[0].url}`, `${method} ${T}${upstream}`);
    assert.equal(ok.calls[0].headers["x-user-id"], `${role}_1`);
    if (method !== "GET") assert.equal(ok.calls[0].body, '{"x":1}');
    for (const wrong of ["hub_staff", "shipper", "admin", "user", "seller"].filter((r) => r !== role)) {
      const refused = await call(method, path, wrong, from);
      assert.deepEqual([refused.status, refused.calls.length], [403, 0], wrong);
    }
    const anonymous = await call(method, path, null, from);
    assert.deepEqual([anonymous.status, anonymous.calls.length], [401, 0]);
  });
}

test("ids that could change the upstream path are refused", async () => {
  for (const [role, method, path] of ROUTES) {
    const bad = path.replace(/\/(u-1|d1|o1|f1|r1)(?=\/)/, "/..%2Finternal");
    if (bad === path) continue;
    const res = await call(method, bad, role, "10.0.2.1");
    assert.deepEqual([res.status, res.calls.length], [404, 0], bad);
  }
});

test("the API description lists every dispatch route", () => {
  const paths = (openapiSpec as any).paths;
  for (const [, method, path] of ROUTES) {
    const key = path
      .split("?")[0]
      .replace("/u-1", "/{userId}")
      .replace(/\/(d1|f1|r1)/, "/{id}")
      .replace("/o1", "/{orderId}");
    assert.ok(paths[key]?.[method.toLowerCase()], `${method} ${key}`);
  }
});
