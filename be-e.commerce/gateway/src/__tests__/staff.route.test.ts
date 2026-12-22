import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import { createApp } from "../app";

const env = (remoteAddress = "127.0.0.1") => ({ incoming: { socket: { remoteAddress } } });

const setup = (role: string, status = 200) => {
  process.env.JWT_SECRET = "test_secret";
  process.env.INTERNAL_SECRET = "internal_secret";
  process.env.TRACKING_SERVICE_URL = "http://tracking-service";
  process.env.USER_SERVICE_URL = "http://user-service";
  const token = jwt.sign({ userId: `${role}_1`, email: `${role}@example.com`, role }, process.env.JWT_SECRET);
  const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any) => {
    calls.push({ url: String(input), method: init?.method, headers: init?.headers ?? {}, body: init?.body });
    return new Response(JSON.stringify({ success: status < 400 }), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as any;
  return { token, calls, restore: () => (globalThis.fetch = originalFetch) };
};

const req = (path: string, init: RequestInit = {}) => createApp().request(path, init, env());
const post = (path: string, body: unknown, token?: string) =>
  req(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

test("each portal only accepts its own role", async () => {
  for (const [role, path, status] of [
    ["hub_staff", "/api/hub/me", 200],
    ["shipper", "/api/shipper/me", 200],
    ["shipper", "/api/hub/me", 403],
    ["hub_staff", "/api/shipper/me", 403],
    ["user", "/api/hub/me", 403],
    ["seller", "/api/shipper/me", 403],
    ["admin", "/api/hub/me", 403],
  ] as const) {
    const s = setup(role);
    try {
      const res = await req(path, { headers: { Authorization: `Bearer ${s.token}` } });
      assert.equal(res.status, status, `${role} ${path}`);
      assert.equal(s.calls.length, status === 200 ? 1 : 0);
    } finally {
      s.restore();
    }
  }
});

test("staff tokens are refused by every buyer API", async () => {
  for (const role of ["hub_staff", "shipper"])
    for (const path of ["/api/cart", "/api/wallets", "/api/payments", "/api/users/profile", "/api/tracking/orders/o1"]) {
      const s = setup(role);
      try {
        const res = await req(path, {
          headers: { Authorization: `Bearer ${s.token}`, "accept-language": "en" },
        });
        assert.equal(res.status, 403, `${role} ${path}`);
        assert.deepEqual(await res.json(), {
          success: false,
          message: "Staff accounts cannot use this API",
          code: "auth.staffNotAllowed",
        });
        assert.equal(s.calls.length, 0);
      } finally {
        s.restore();
      }
    }
});

test("no bearer or a bad one -> 401 on every signed-in staff route", async () => {
  const s = setup("hub_staff");
  try {
    for (const [m, p] of [
      ["GET", "/api/hub/me"],
      ["POST", "/api/hub/scan"],
      ["POST", "/api/hub/logout"],
      ["POST", "/api/hub/change-password"],
      ["GET", "/api/shipper/me"],
      ["POST", "/api/shipper/logout"],
      ["POST", "/api/shipper/change-password"],
      ["POST", "/api/shipper/orders/o1/location"],
      ["POST", "/api/shipper/orders/o1/complete"],
    ]) {
      assert.equal((await req(p, { method: m })).status, 401, `${m} ${p}`);
      const bad = await req(p, { method: m, headers: { Authorization: "Bearer junk" } });
      assert.equal(bad.status, 401, `${m} ${p} junk`);
    }
    assert.equal(s.calls.length, 0);
  } finally {
    s.restore();
  }
});

test("login and refresh need no bearer and reach the staff API of the user service", async () => {
  const s = setup("hub_staff");
  try {
    for (const portal of ["hub", "shipper"])
      for (const action of ["login", "refresh-token"]) {
        const res = await post(`/api/${portal}/${action}`, { a: 1 });
        assert.equal(res.status, 200);
        const call = s.calls.at(-1)!;
        assert.equal(`${call.method} ${call.url}`, `POST http://user-service/api/staff/${portal}/${action}`);
        assert.equal(call.headers["x-internal-secret"], "internal_secret");
        assert.equal(call.body, '{"a":1}');
      }
  } finally {
    s.restore();
  }
});

test("signed-in hub routes forward the token's identity, not forged headers", async () => {
  const s = setup("hub_staff");
  try {
    const res = await req("/api/hub/me", {
      headers: { Authorization: `Bearer ${s.token}`, "x-user-id": "victim", "x-user-role": "admin" },
    });
    assert.equal(res.status, 200);
    await post("/api/hub/scan", { orderId: "o1", type: "picked_up" }, s.token);
    await post("/api/hub/logout", {}, s.token);
    await post("/api/hub/change-password", { oldPassword: "a", newPassword: "b" }, s.token);
    assert.deepEqual(
      s.calls.map((c) => `${c.method} ${c.url}`),
      [
        "GET http://tracking-service/api/tracking/hub/me",
        "POST http://tracking-service/api/tracking/hub/scan",
        "POST http://user-service/api/staff/hub/logout",
        "POST http://user-service/api/staff/hub/change-password",
      ],
    );
    for (const c of s.calls) {
      assert.equal(c.headers["x-user-id"], "hub_staff_1");
      assert.equal(c.headers["x-user-role"], "hub_staff");
    }
    assert.equal(s.calls[1].body, '{"orderId":"o1","type":"picked_up"}');
  } finally {
    s.restore();
  }
});

test("shipper routes reach tracking; an order id cannot change the path", async () => {
  const s = setup("shipper");
  try {
    for (const sub of ["location", "complete"]) {
      assert.equal((await post(`/api/shipper/orders/o1/${sub}`, { lat: 1 }, s.token)).status, 200);
    }
    assert.deepEqual(
      s.calls.map((c) => c.url),
      ["location", "complete"].map((x) => `http://tracking-service/api/tracking/shipper/orders/o1/${x}`),
    );
    for (const sub of ["location", "complete"]) {
      assert.equal((await post(`/api/shipper/orders/..%2Fx/${sub}`, {}, s.token)).status, 404);
    }
    assert.equal(s.calls.length, 2);
  } finally {
    s.restore();
  }
});

test("the old staff paths under /api/tracking are gone", async () => {
  for (const role of ["user", "hub_staff", "shipper", "admin"]) {
    const s = setup(role);
    try {
      for (const p of ["/api/tracking/hub/me", "/api/tracking/shipper/me"]) {
        assert.equal((await req(p, { headers: { Authorization: `Bearer ${s.token}` } })).status, 404, `${role} ${p}`);
      }
      assert.equal(s.calls.length, 0);
    } finally {
      s.restore();
    }
  }
});

test("the sixth failed staff sign-in from one address is blocked", async () => {
  for (const [portal, ip] of [
    ["hub", "10.9.0.1"],
    ["shipper", "10.9.0.2"],
  ]) {
    const s = setup("hub_staff", 401);
    try {
      const app = createApp();
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        const res = await app.request(
          `/api/${portal}/login`,
          { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
          env(ip),
        );
        statuses.push(res.status);
      }
      assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
    } finally {
      s.restore();
    }
  }
});
