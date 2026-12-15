import { INVENTORY_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { inventories, products } from "../db/schema";
import recommendationRoutes from "../routes/recommendation.route";
import { resetRecommendationIndex } from "../services/recommendation.service";
import { makeInventory, makeProduct } from "./helpers/fixtures";

process.env.INTERNAL_SECRET = "s3cret";

type Product = Awaited<ReturnType<typeof makeProduct>>;
let phones: Product[];
let shirts: Product[];

/** Replies to activity-service calls; each test sets what it needs. */
let reply: (url: string, init?: RequestInit) => Promise<Response>;
let asked: { url: string; secret: string | null }[];

const many = async (n: number, name: string, type: string, text: string) => {
  const out: Product[] = [];
  for (let i = 0; i < n; i++) {
    const p = await makeProduct({ name: `${name} no${i}`, type, description: text });
    await makeInventory(p.id);
    out.push(p);
  }
  return out;
};

before(setupTestDb);
beforeEach(async () => {
  await resetTables(...INVENTORY_TABLES);
  resetRecommendationIndex();
  phones = await many(20, "Phone", "E", "smartphone camera");
  shirts = await many(20, "Shirt", "F", "cotton sleeve");
  asked = [];
  reply = async () => Response.json(signals());
  mock.method(globalThis, "fetch", (async (url: string | URL, init?: RequestInit) => {
    asked.push({ url: String(url), secret: new Headers(init?.headers).get("x-internal-secret") });
    return reply(String(url), init);
  }) as typeof fetch);
});
afterEach(() => mock.restoreAll());
after(teardownTestDb);

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
/** The signals reply for these views (newest first) and purchases. */
const signals = (viewed: string[] = [], purchased: string[] = []) => ({
  items: [
    ...viewed.map((productId, i) => ({ activity: "view", productId, count: 1, lastAt: at(i) })),
    ...purchased.map((productId) => ({ activity: "buy", productId, count: 1, lastAt: at(60) })),
  ],
  searches: [],
  purchased,
});

const app = new Hono().route("/api/recommendations", recommendationRoutes);
const home = async (query = "", headers: Record<string, string> = { "x-internal-secret": "s3cret", "x-user-id": "u1" }) => {
  const res = await app.request(`/api/recommendations/home${query}`, { headers });
  return { status: res.status, body: (await res.json()) as any };
};
const ids = (items: { _id: string }[]) => items.map((p) => p._id);
const NOTHING = { success: true, source: "none", recommended: [], recentlyViewed: [] };

test("home needs the internal secret and a user", async () => {
  assert.equal((await home("", { "x-user-id": "u1" })).status, 401);
  assert.equal((await home("", { "x-internal-secret": "s3cret" })).status, 401);
  assert.deepEqual(asked, []);
});

test("home asks activity-service for this user's signals, with the secret", async () => {
  await home("", { "x-internal-secret": "s3cret", "x-user-id": "u/1" });
  assert.equal(asked.length, 1);
  assert.ok(asked[0].url.endsWith("/internal/signals/u%2F1"), asked[0].url);
  assert.equal(asked[0].secret, "s3cret");
});

test("home returns similar products and what was viewed, without overlap or purchases", async () => {
  reply = async () => Response.json(signals([phones[1].id, phones[0].id], [phones[2].id]));
  const { status, body } = await home();
  assert.equal(status, 200);
  assert.equal(body.source, "personal");
  assert.deepEqual(ids(body.recentlyViewed), [phones[1].id, phones[0].id]);
  assert.equal(body.recommended.length, 12);
  assert.ok(body.recommended.every((p: any) => p.type === "E" && p.name && p.price > 0));
  for (const p of [phones[0], phones[1], phones[2]]) assert.ok(!ids(body.recommended).includes(p.id));
});

test("a product sold out or withdrawn after the index was built is not shown", async () => {
  reply = async () => Response.json(signals([phones[0].id]));
  const first = ids((await home()).body.recommended);
  await getDb().update(inventories).set({ quantity: 0 }).where(eq(inventories.productId, first[0]));
  await getDb().update(products).set({ status: "rejected" }).where(eq(products.id, first[1]));
  const second = ids((await home()).body.recommended);
  assert.equal(second.length, 12);
  assert.ok(!second.includes(first[0]) && !second.includes(first[1]));
});

test("ids that are not uuids are skipped, the rest still counts", async () => {
  reply = async () => Response.json(signals(["junk", phones[0].id], ["junk2"]));
  const { body } = await home();
  assert.equal(body.source, "personal");
  assert.deepEqual(ids(body.recentlyViewed), [phones[0].id]);
});

test("the home page survives any failure of activity-service", async () => {
  const failures: [string, typeof reply][] = [
    ["network error", async () => { throw new TypeError("fetch failed"); }],
    ["500", async () => Response.json({ success: false }, { status: 500 })],
    ["not JSON", async () => new Response("<html>")],
    ["wrong shape", async () => Response.json({ success: true })],
    ["hangs", (_url, init) => new Promise((_, reject) => {
      // Keeps the process alive like a real socket would.
      const alive = setTimeout(() => reject(new Error("never aborted")), 5000);
      init!.signal!.addEventListener("abort", () => { clearTimeout(alive); reject(init!.signal!.reason); });
    })],
  ];
  for (const [name, fail] of failures) {
    reply = fail;
    const started = Date.now();
    const { status, body } = await home();
    assert.equal(status, 200, name);
    assert.deepEqual(body, NOTHING, name);
    assert.ok(Date.now() - started < 1500, `${name}: ${Date.now() - started} ms`);
  }
});

test("a user without history gets nothing personal", async () => {
  assert.deepEqual((await home()).body, NOTHING);
});

test("limit is clamped to 1..24, default 12", async () => {
  reply = async () => Response.json(signals([phones[0].id]));
  for (const [q, n] of [["", 12], ["?limit=0", 12], ["?limit=-3", 12], ["?limit=abc", 12], ["?limit=5", 5], ["?limit=99", 24]] as const)
    assert.equal((await home(q)).body.recommended.length, n, q);
});

test("index: first build failing gives nothing, a failed refresh keeps the old one", async () => {
  reply = async () => Response.json(signals([phones[0].id]));
  const db = getDb();
  const breakDb = () => mock.method(db, "select", () => { throw new Error("db down"); }, { times: 1 });

  breakDb();
  assert.deepEqual((await home()).body, NOTHING);
  assert.equal((await home()).body.source, "personal", "the next request builds it");

  mock.timers.enable({ apis: ["Date"], now: Date.now() + 6 * 60_000 });
  try {
    const broken = breakDb();
    assert.equal((await home()).body.source, "personal");
    assert.equal(broken.mock.callCount(), 1, "a refresh was attempted");
  } finally {
    mock.timers.reset();
  }
});

const alsoBought = async (query = "") =>
  (await (await app.request(`/api/recommendations/also-bought/${phones[0].id}${query}`, { headers: { "x-internal-secret": "s3cret" } })).json()) as any;

test("also-bought returns full products in co-purchase order, sellable only", async () => {
  const [a, b, gone] = shirts;
  await getDb().update(inventories).set({ quantity: 0 }).where(eq(inventories.productId, gone.id));
  reply = async () => Response.json({ success: true, data: [b.id, gone.id, "junk", a.id] });
  assert.deepEqual(ids((await alsoBought()).data), [b.id, a.id]);
  assert.ok(asked[0].url.includes(`/api/activities/also-bought/${phones[0].id}?limit=20`), asked[0].url);
  assert.deepEqual(ids((await alsoBought("?limit=1")).data), [b.id]);
});

test("also-bought is empty, not an error, when activity-service is down", async () => {
  reply = async () => { throw new TypeError("fetch failed"); };
  assert.deepEqual(await alsoBought(), { success: true, data: [] });
});
