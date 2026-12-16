import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test_secret";
process.env.INTERNAL_SECRET = "internal_secret";
process.env.ACTIVITY_SERVICE_URL = "http://activity";
// As in the real env files: only PRODUCT_SERVICE_URL is set.
delete process.env.INVENTORY_SERVICE_URL;
process.env.PRODUCT_SERVICE_URL = "http://inventory";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createApp } = require("../app") as typeof import("../app");

const realFetch = globalThis.fetch;
let upstream: { url: string; headers: Headers }[] = [];
beforeEach(() => {
  upstream = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    upstream.push({ url: String(url), headers: new Headers(init?.headers) });
    return Response.json({ success: true });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const get = (path: string, headers: Record<string, string> = {}) => createApp().request(path, { headers });
const bearer = (userId: string) => ({
  authorization: `Bearer ${jwt.sign({ userId, email: "a@example.test" }, "test_secret")}`,
});

test("home needs a token", async () => {
  assert.equal((await get("/api/recommendations/home")).status, 401);
  assert.deepEqual(upstream, []);
});

test("home is always for the token's user, whatever the client sends", async () => {
  const res = await get("/api/recommendations/home?limit=5&userId=u2", { ...bearer("u1"), "x-user-id": "u2" });
  assert.equal(res.status, 200);
  assert.equal(upstream[0].url, "http://inventory/api/recommendations/home?limit=5");
  assert.equal(upstream[0].headers.get("x-user-id"), "u1");
  assert.equal(upstream[0].headers.get("x-internal-secret"), "internal_secret");
});

test("limit cannot smuggle other query parameters", async () => {
  await get("/api/recommendations/home?limit=5%26x%3D1", bearer("u1"));
  assert.equal(upstream[0].url, "http://inventory/api/recommendations/home?limit=5%26x%3D1");
});

test("also-bought is public", async () => {
  assert.equal((await get("/api/recommendations/also-bought/p1?limit=3")).status, 200);
  assert.equal((await get("/api/recommendations/also-bought/p1")).status, 200);
  assert.deepEqual(upstream.map((u) => u.url), [
    "http://inventory/api/recommendations/also-bought/p1?limit=3",
    "http://inventory/api/recommendations/also-bought/p1",
  ]);
});

test("also-bought cannot be steered to an internal route", async () => {
  const res = await get("/api/recommendations/also-bought/..%2F..%2F..%2Finternal%2Fsignals%2Fu1");
  assert.equal(res.status, 400);
  assert.deepEqual(upstream, []);
});
