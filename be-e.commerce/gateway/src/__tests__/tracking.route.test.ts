import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import { createApp } from "../app";

const ENV = { incoming: { socket: { remoteAddress: "127.0.0.1" } } };

const setup = (role: "user" | "admin" = "user") => {
  process.env.JWT_SECRET = "test_secret";
  process.env.INTERNAL_SECRET = "internal_secret";
  process.env.TRACKING_SERVICE_URL = "http://tracking-service";
  process.env.ADMIN_ALLOWED_IPS = "127.0.0.1";
  const token = jwt.sign(
    { userId: `${role}_1`, email: `${role}@example.com`, role },
    process.env.JWT_SECRET,
  );
  const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any) => {
    const headers: Record<string, string> =
      init?.headers instanceof Headers
        ? Object.fromEntries(init.headers.entries())
        : (init?.headers ?? {});
    calls.push({ url: String(input), method: init?.method, headers, body: init?.body });
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as any;
  return { token, calls, restore: () => (globalThis.fetch = originalFetch) };
};

const req = (path: string, init: RequestInit = {}) =>
  createApp().request(path, init, ENV);

test("no bearer -> 401 on every tracking route, service untouched", async () => {
  const s = setup();
  try {
    for (const [m, p] of [
      ["GET", "/api/tracking/orders/x"],
      ["GET", "/api/tracking/orders/x/way"],
      ["PUT", "/api/tracking/orders/x/redelivery"],
      ["GET", "/api/tracking/orders/x/chat"],
      ["POST", "/api/tracking/orders/x/chat"],
      ["POST", "/api/tracking/orders/x/chat/read"],
      ["GET", "/api/tracking/admin/hubs"],
      ["PUT", "/api/tracking/admin/hub-staff/u1"],
      ["DELETE", "/api/tracking/admin/hub-staff/u1"],
    ]) {
      const res = await req(p, { method: m });
      assert.equal(res.status, 401, `${m} ${p}`);
    }
    assert.equal(s.calls.length, 0);
  } finally {
    s.restore();
  }
});

test("choosing a new delivery time reaches the service as that buyer", async () => {
  const s = setup("user");
  try {
    const body = JSON.stringify({ from: "2027-03-11T01:00:00.000Z" });
    const res = await req("/api/tracking/orders/ord1/redelivery", {
      method: "PUT",
      headers: { Authorization: `Bearer ${s.token}`, "content-type": "application/json" },
      body,
    });
    assert.equal(res.status, 200);
    assert.equal(s.calls[0].url, "http://tracking-service/api/tracking/orders/ord1/redelivery");
    assert.equal(s.calls[0].method, "PUT");
    assert.equal(s.calls[0].headers["x-user-id"], "user_1");
  } finally {
    s.restore();
  }
});

test("user token on GET /orders/:id reaches service with x-user-* headers", async () => {
  const s = setup("user");
  try {
    const res = await req("/api/tracking/orders/ord1", {
      headers: { Authorization: `Bearer ${s.token}` },
    });
    assert.equal(res.status, 200);
    assert.equal(s.calls.length, 1);
    assert.equal(s.calls[0].url, "http://tracking-service/api/tracking/orders/ord1");
    assert.equal(s.calls[0].method, "GET");
    assert.equal(s.calls[0].headers["x-user-id"], "user_1");
    assert.equal(s.calls[0].headers["x-user-role"], "user");
    assert.equal(s.calls[0].headers["x-internal-secret"], "internal_secret");
  } finally {
    s.restore();
  }
});

test("user token on admin routes -> 403 even with forged admin header", async () => {
  const s = setup("user");
  try {
    for (const [m, p] of [
      ["GET", "/api/tracking/admin/hubs"],
      ["PUT", "/api/tracking/admin/hub-staff/u1"],
      ["DELETE", "/api/tracking/admin/hub-staff/u1"],
    ]) {
      const res = await req(p, {
        method: m,
        headers: { Authorization: `Bearer ${s.token}`, "x-user-role": "admin" },
      });
      assert.equal(res.status, 403, `${m} ${p}`);
    }
    assert.equal(s.calls.length, 0);
  } finally {
    s.restore();
  }
});

test("admin token reaches the three admin routes", async () => {
  const s = setup("admin");
  try {
    const h = { Authorization: `Bearer ${s.token}`, "content-type": "application/json" };
    assert.equal((await req("/api/tracking/admin/hubs", { headers: h })).status, 200);
    assert.equal(
      (await req("/api/tracking/admin/hub-staff/u1", {
        method: "PUT",
        headers: h,
        body: JSON.stringify({ hubCode: "HN" }),
      })).status,
      200,
    );
    assert.equal(
      (await req("/api/tracking/admin/hub-staff/u1", { method: "DELETE", headers: h })).status,
      200,
    );
    assert.deepEqual(
      s.calls.map((c) => `${c.method} ${c.url}`),
      [
        "GET http://tracking-service/api/tracking/admin/hubs",
        "PUT http://tracking-service/api/tracking/admin/hub-staff/u1",
        "DELETE http://tracking-service/api/tracking/admin/hub-staff/u1",
      ],
    );
    assert.equal(s.calls[0].headers["x-user-role"], "admin");
  } finally {
    s.restore();
  }
});

test("internal and unlisted tracking paths never reach the service", async () => {
  const s = setup("admin");
  try {
    const h = { Authorization: `Bearer ${s.token}` };
    for (const p of [
      "/api/tracking/internal/shipments/x/cancel",
      "/api/tracking/orders/../internal/shipments/x/cancel",
      "/api/tracking/orders/%2e%2e/internal/shipments/x/cancel",
      "/api/tracking/orders/..%2Finternal%2Fshipments%2Fx%2Fcancel",
      "/api/tracking/orders/x/extra",
      "/api/tracking/admin/other",
    ]) {
      for (const m of ["GET", "POST"]) {
        await req(p, { method: m, headers: h });
      }
    }
    for (const c of s.calls) {
      assert.ok(
        !c.url.includes("/internal/") && !/\.\./.test(c.url),
        `leaked: ${c.url}`,
      );
    }
  } finally {
    s.restore();
  }
});

test("no bearer -> 401 on the admin shipper and simulation routes", async () => {
  const s = setup();
  try {
    for (const [m, p] of [
      ["PUT", "/api/tracking/admin/shippers/u1"],
      ["DELETE", "/api/tracking/admin/shippers/u1"],
      ["POST", "/api/tracking/admin/shipments/o1/simulate"],
    ]) {
      assert.equal((await req(p, { method: m })).status, 401, `${m} ${p}`);
    }
    assert.equal(s.calls.length, 0);
  } finally {
    s.restore();
  }
});

test("user token on the admin shipper and simulate routes -> 403", async () => {
  const s = setup("user");
  try {
    for (const [m, p] of [
      ["PUT", "/api/tracking/admin/shippers/u1"],
      ["DELETE", "/api/tracking/admin/shippers/u1"],
      ["POST", "/api/tracking/admin/shipments/x/simulate"],
    ]) {
      const res = await req(p, { method: m, headers: { Authorization: `Bearer ${s.token}` } });
      assert.equal(res.status, 403, `${m} ${p}`);
    }
    assert.equal(s.calls.length, 0);
  } finally {
    s.restore();
  }
});

test("admin token reaches the shipper and simulate routes", async () => {
  const s = setup("admin");
  try {
    const h = { Authorization: `Bearer ${s.token}`, "content-type": "application/json" };
    assert.equal((await req("/api/tracking/admin/shippers/u1", { method: "PUT", headers: h, body: "{}" })).status, 200);
    assert.equal((await req("/api/tracking/admin/shippers/u1", { method: "DELETE", headers: h })).status, 200);
    assert.equal((await req("/api/tracking/admin/shipments/o1/simulate", { method: "POST", headers: h, body: "{}" })).status, 200);
    assert.deepEqual(
      s.calls.map((c) => `${c.method} ${c.url}`),
      [
        "PUT http://tracking-service/api/tracking/admin/shippers/u1",
        "DELETE http://tracking-service/api/tracking/admin/shippers/u1",
        "POST http://tracking-service/api/tracking/admin/shipments/o1/simulate",
      ],
    );
  } finally {
    s.restore();
  }
});

test("GET /admin/staff: 401 without token, 403 for a user, forwarded for an admin", async () => {
  const anon = setup();
  try {
    assert.equal((await req("/api/tracking/admin/staff")).status, 401);
    assert.equal(anon.calls.length, 0);
  } finally {
    anon.restore();
  }
  const user = setup("user");
  try {
    const res = await req("/api/tracking/admin/staff", {
      headers: { Authorization: `Bearer ${user.token}`, "x-user-role": "admin" },
    });
    assert.equal(res.status, 403);
    assert.equal(user.calls.length, 0);
  } finally {
    user.restore();
  }
  const admin = setup("admin");
  try {
    const res = await req("/api/tracking/admin/staff", { headers: { Authorization: `Bearer ${admin.token}` } });
    assert.equal(res.status, 200);
    assert.deepEqual(
      admin.calls.map((c) => `${c.method} ${c.url}`),
      ["GET http://tracking-service/api/tracking/admin/staff"],
    );
  } finally {
    admin.restore();
  }
});

test("a buyer's messages about an order reach the service with their id", async () => {
  const s = setup("user");
  try {
    for (const [method, path] of [["GET", "chat"], ["POST", "chat"], ["POST", "chat/read"]]) {
      const res = await req(`/api/tracking/orders/ord1/${path}`, {
        method,
        headers: { Authorization: `Bearer ${s.token}`, "content-type": "application/json" },
        ...(method === "GET" ? {} : { body: '{"x":1}' }),
      });
      assert.equal(res.status, 200);
      const last = s.calls.at(-1)!;
      assert.deepEqual([last.method, last.url, last.headers["x-user-id"]], [method, `http://tracking-service/api/tracking/orders/ord1/${path}`, "user_1"]);
    }
  } finally {
    s.restore();
  }
});
