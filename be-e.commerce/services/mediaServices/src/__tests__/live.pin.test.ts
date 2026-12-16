import "./helpers/db";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { liveSessions } from "../db/schema";
import { setRawEventPublisher } from "../events/producer";
import { setInventoryFetch } from "../live/inventory";
import { app } from "../app";

const P1 = "11111111-1111-4111-8111-111111111111"; // seller s1, sale 20 %
const P2 = "22222222-2222-4222-8222-222222222222"; // seller s1, no sale
const P3 = "33333333-3333-4333-8333-333333333333"; // seller s2
const INV1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INV2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

// The REAL inventory-service shapes (see task-4-report.md).
const product = (id: string, price: number, sale: number, imageUrl?: string) => ({
  success: true,
  data: { _id: id, name: `Product ${id.slice(0, 2)}`, normalize: "x", description: "d", price, sale, ...(imageUrl ? { imageUrl } : {}), status: "approved", reviews: [] },
});
const PRODUCTS: Record<string, unknown> = {
  [P1]: product(P1, 100001, 20, "https://img/p1.png"),
  [P2]: product(P2, 50000, 0),
  [P3]: product(P3, 70000, 0, "https://img/p3.png"),
};
const row = (invId: string, sellerId: string, p: any) => ({
  _id: invId,
  name: "x",
  sellerId,
  productId: p, // populated product object, or null
  quantity: 5,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});
const SELLER_ROWS: Record<string, unknown[]> = {
  s1: [row(INV1, "s1", (PRODUCTS[P1] as any).data), row(INV2, "s1", (PRODUCTS[P2] as any).data), row("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "s1", null)],
};

const calls: string[] = [];
const fakeFetch = (async (input: any) => {
  const url = String(input);
  calls.push(url);
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  let m = /\/api\/inventory\/seller\/([^/?]+)$/.exec(url);
  if (m) {
    const rows = SELLER_ROWS[decodeURIComponent(m[1])];
    return rows ? json(200, rows) : json(404, { success: false, message: "No inventory found" });
  }
  m = /\/api\/products\/([^/?]+)$/.exec(url);
  if (m) return PRODUCTS[m[1]] ? json(200, PRODUCTS[m[1]]) : json(404, { success: false, message: "Product does not exists" });
  return json(500, {});
}) as typeof fetch;

const events: any[] = [];
const call = (user: string | null, method: string, path: string, body?: unknown) =>
  app.request(`/api/media${path}`, {
    method,
    headers: {
      ...(user ? { "x-user-id": user, "x-user-role": "seller" } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
const json = async (r: Response) => (await r.json()) as any;

const session = async (seller = "s1", status: "scheduled" | "live" | "ended" = "live") => {
  const created = await json(await call(seller, "POST", "/live", { title: "T" }));
  const id = created.data.id as string;
  await getDb().update(liveSessions).set({ status }).where(eq(liveSessions.id, id));
  events.length = 0;
  return id;
};
const pinnedOf = async (id: string) => (await getDb().select().from(liveSessions).where(eq(liveSessions.id, id)))[0].pinnedProduct;

before(async () => {
  process.env.LIVEKIT_URL = "ws://localhost:7880";
  process.env.LIVEKIT_API_KEY = "devkey";
  process.env.LIVEKIT_API_SECRET = "secret-secret-secret-secret-secret";
  process.env.INVENTORY_SERVICE_URL = "http://inventory.test";
  await setupTestDb();
});
after(async () => {
  setRawEventPublisher(null);
  setInventoryFetch(null);
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTables("live_sessions", "live_messages");
  events.length = 0;
  calls.length = 0;
  setRawEventPublisher(async (_k, e) => {
    events.push(e);
  });
  setInventoryFetch(fakeFetch);
});

describe("live pin", () => {
  it("pins an owned product: stores the full shape with the effective price and publishes live.pinned", async () => {
    const id = await session();
    const res = await call("s1", "POST", `/live/${id}/pin`, { productId: P1 });
    assert.equal(res.status, 200);
    const expected = { productId: P1, inventoryId: INV1, sellerId: "s1", name: "Product 11", price: 80001, image: "https://img/p1.png" };
    assert.deepEqual((await json(res)).data.pinnedProduct, expected);
    assert.deepEqual(await pinnedOf(id), expected);
    assert.deepEqual(events, [{ type: "live.pinned", sessionId: id, product: expected }]);
  });

  it("uses the list price when there is no sale, and an empty image when the product has none", async () => {
    const id = await session();
    await call("s1", "POST", `/live/${id}/pin`, { productId: P2 });
    const p: any = await pinnedOf(id);
    assert.equal(p.price, 50000);
    assert.equal(p.image, "");
  });

  it("works while the session is scheduled; repinning replaces the pin", async () => {
    const id = await session("s1", "scheduled");
    assert.equal((await call("s1", "POST", `/live/${id}/pin`, { productId: P1 })).status, 200);
    assert.equal((await call("s1", "POST", `/live/${id}/pin`, { productId: P2 })).status, 200);
    assert.equal(((await pinnedOf(id)) as any).productId, P2);
  });

  it("a product owned by another seller, an unknown product, or a seller with no inventory is 400", async () => {
    const id = await session();
    for (const productId of [P3, "44444444-4444-4444-8444-444444444444", "not-a-uuid"]) {
      const res = await call("s1", "POST", `/live/${id}/pin`, { productId });
      assert.equal(res.status, 400, productId);
      assert.equal((await json(res)).message, "Sản phẩm không thuộc shop của bạn");
    }
    const other = await session("s9");
    assert.equal((await call("s9", "POST", `/live/${other}/pin`, { productId: P1 })).status, 400);
    assert.equal(await pinnedOf(id), null);
    assert.equal(events.length, 0);
  });

  it("a missing productId is 400", async () => {
    const id = await session();
    assert.equal((await call("s1", "POST", `/live/${id}/pin`, {})).status, 400);
  });

  it("another seller cannot pin or unpin (403); an anonymous caller is 401; a buyer role is 403", async () => {
    const id = await session();
    assert.equal((await call("s2", "POST", `/live/${id}/pin`, { productId: P3 })).status, 403);
    assert.equal((await call("s2", "DELETE", `/live/${id}/pin`)).status, 403);
    assert.equal((await call(null, "POST", `/live/${id}/pin`, { productId: P1 })).status, 401);
    const buyer = await app.request(`/api/media/live/${id}/pin`, {
      method: "POST",
      headers: { "x-user-id": "s1", "x-user-role": "buyer", "content-type": "application/json" },
      body: JSON.stringify({ productId: P1 }),
    });
    assert.equal(buyer.status, 403);
    assert.equal(await pinnedOf(id), null);
  });

  it("an ended session is 409; an unknown session is 404", async () => {
    const id = await session("s1", "ended");
    const res = await call("s1", "POST", `/live/${id}/pin`, { productId: P1 });
    assert.equal(res.status, 409);
    assert.equal((await json(res)).message, "Buổi live đã kết thúc");
    assert.equal((await call("s1", "DELETE", `/live/${id}/pin`)).status, 409);
    assert.equal((await call("s1", "POST", `/live/00000000-0000-4000-8000-000000000000/pin`, { productId: P1 })).status, 404);
  });

  it("inventory down is 503 and nothing changes", async () => {
    const id = await session();
    setInventoryFetch((async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch);
    assert.equal((await call("s1", "POST", `/live/${id}/pin`, { productId: P1 })).status, 503);
    assert.equal(await pinnedOf(id), null);
    assert.equal(events.length, 0);
  });

  it("unpin sets null and publishes live.pinned with product null", async () => {
    const id = await session();
    await call("s1", "POST", `/live/${id}/pin`, { productId: P1 });
    events.length = 0;
    const res = await call("s1", "DELETE", `/live/${id}/pin`);
    assert.equal(res.status, 200);
    assert.equal((await json(res)).data.pinnedProduct, null);
    assert.equal(await pinnedOf(id), null);
    assert.deepEqual(events, [{ type: "live.pinned", sessionId: id, product: null }]);
  });
});
