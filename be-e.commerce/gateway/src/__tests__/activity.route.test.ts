import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test_secret";
process.env.INTERNAL_SECRET = "internal_secret";
process.env.ACTIVITY_SERVICE_URL = "http://activity";
process.env.INVENTORY_SERVICE_URL = "http://inventory";
process.env.USER_SERVICE_URL = "http://user";

// Routes read their base URL when loaded, so load them after the env is set.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createApp } = require("../app") as typeof import("../app");

const realFetch = globalThis.fetch;
let upstream: string[] = [];
beforeEach(() => {
  upstream = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    upstream.push(`${init?.method} ${url}`);
    return Response.json({ success: true });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const call = (method: string, path: string, as?: string, body?: unknown) =>
  createApp().request(path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(as
        ? { authorization: `Bearer ${jwt.sign({ userId: as, email: "a@example.test" }, "test_secret")}` }
        : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

// [method, public path, upstream path] of every route about one user's activity.
const OWN: [string, string, string][] = [
  ["GET", "/api/activities/recent/u1", "http://activity/api/activities/recent/u1"],
  ["GET", "/api/activities/history/u1", "http://activity/api/activities/history/u1"],
  ["GET", "/api/activities/queue/u1", "http://activity/api/activities/queue/u1"],
  ["DELETE", "/api/activities/queue/u1", "http://activity/api/activities/queue/u1"],
  ["POST", "/api/activities/flush/u1", "http://activity/api/activities/flush/u1"],
];

for (const [method, path, target] of OWN) {
  test(`${method} ${path}: only for u1`, async () => {
    assert.equal((await call(method, path)).status, 401, "no token");
    assert.equal((await call(method, path, "u2")).status, 403, "someone else");
    assert.deepEqual(upstream, [], "a refused call must not reach the service");
    assert.equal((await call(method, path, "u1")).status, 200, "the owner");
    assert.deepEqual(upstream, [`${method} ${target}`]);
  });
}

// Seller ids are public, so a signed-in stranger knows them.
for (const method of ["GET", "PUT", "DELETE"]) {
  test(`${method} /api/sellers/:userId: only for that account`, async () => {
    const body = method === "PUT" ? { phone: "1" } : undefined;
    assert.equal((await call(method, "/api/sellers/u1", undefined, body)).status, 401);
    assert.equal((await call(method, "/api/sellers/u1", "u2", body)).status, 403);
    assert.deepEqual(upstream, []);
    assert.equal((await call(method, "/api/sellers/u1", "u1", body)).status, 200);
    assert.deepEqual(upstream, [`${method} http://user/api/sellers/u1`]);
  });
}

test("a seller's public page stays public", async () => {
  assert.equal((await call("GET", "/api/sellers/u1/public")).status, 200);
});

test("POST /api/activities records only for the signed-in user", async () => {
  const event = { activity: "view", productId: "p1" };
  const post = (userId: unknown) => call("POST", "/api/activities", "u2", { ...event, userId });
  assert.equal((await post("u1")).status, 403);
  assert.equal((await post(undefined)).status, 403);
  assert.deepEqual(upstream, []);
  assert.equal((await post("u2")).status, 200);
  assert.deepEqual(upstream, ["POST http://activity/api/activities"]);
});

// Replaced by /api/recommendations; nothing may still reach them.
for (const [method, path] of [
  ["GET", "/api/redis/recommendations/u1"],
  ["GET", "/api/redis/recommendations-recent/u1"],
  ["POST", "/api/redis/recommendations/u1"],
  ["POST", "/api/products/recommend/u1"],
  ["POST", "/api/products/recommend"],
]) {
  test(`${method} ${path} is gone`, async () => {
    assert.equal((await call(method, path, "u1")).status, 404);
    assert.deepEqual(upstream, []);
  });
}

test("also-bought stays public", async () => {
  assert.equal((await call("GET", "/api/activities/also-bought/p1")).status, 200);
});

// The public also-bought route pastes a decoded id into the upstream URL, so an
// encoded slash could otherwise climb to a route the gateway protects or hides.
for (const path of [
  "/api/activities/also-bought/..%2Frecent%2Fvictim",
  "/api/activities/also-bought/..%2f..%2f..%2Finternal%2Fsignals%2Fvictim",
  "/api/activities/also-bought/..%5Crecent%5Cvictim",
  "/api/activities/also-bought/%252e%252e",
  "/api/inventory/product/..%2Fsearch",
  "/api/inventory/product/x%3Fa=1",
  "/api/inventory/product/x%23a",
  // fetch() drops tabs and line breaks from a URL, which turns these into "..".
  "/api/activities/also-bought/.%09.",
  "/api/activities/also-bought/.%0A.",
  "/api/activities/also-bought/.%0d.",
]) {
  test(`an encoded path trick never reaches a service: ${path}`, async () => {
    const res = await call("GET", path);
    assert.equal(res.status, 400);
    assert.deepEqual(upstream, []);
  });
}

test("ordinary encoded characters in a path still work", async () => {
  assert.equal((await call("GET", "/api/products/top/type/Home%20%26%20%C4%90%E1%BB%93.v2")).status, 200);
  assert.equal(upstream.length, 1);
});

for (const path of ["purchases", "sale", "point", "type/Electronics", "list-type"]) {
  test(`top/${path} passes the requested page on`, async () => {
    const url = `/api/products/top/${path}?limit=12&lastId=x`;
    assert.equal((await call("GET", url)).status, 200);
    assert.deepEqual(upstream, [`GET http://inventory${url}`]);
  });
}

// Stock and units sold change only through an order: payment-service calls
// inventory-service directly.
for (const path of ["i1/buy", "buy/batch", "i1/restore", "restore/batch"]) {
  test(`POST /api/inventory/${path} is not reachable from outside`, async () => {
    assert.equal((await call("POST", `/api/inventory/${path}`, "u1", { quantity: 1 })).status, 404);
    assert.deepEqual(upstream, []);
  });
}

// inventory-service has sibling routes next to /:productId that only admins may
// reach, through /api/admin/products/*.
for (const word of ["moderation", "moderation?status=pending", "stats", "%6doderation", "st%61ts"]) {
  test(`GET /api/products/${word} is not a product`, async () => {
    assert.equal((await call("GET", `/api/products/${word}`)).status, 404);
    assert.equal((await call("GET", `/api/products/${word}`, "u1")).status, 404);
    assert.deepEqual(upstream, []);
  });
}

test("a product page is still public", async () => {
  const id = "01a21885-1964-7424-8ac3-0b03e71fe166";
  assert.equal((await call("GET", `/api/products/${id}`)).status, 200);
  assert.deepEqual(upstream, [`GET http://inventory/api/products/${id}`]);
});

test("the admin lists refuse a visitor and an ordinary user", async () => {
  for (const path of ["/api/admin/products/moderation", "/api/admin/products/stats"]) {
    assert.equal((await call("GET", path)).status, 401);
    const res = await call("GET", path, "u1");
    assert.ok([401, 403].includes(res.status), `${path}: ${res.status}`);
    assert.ok(!upstream.some((u) => u.includes("/api/products/")), "must not reach inventory-service");
  }
});
