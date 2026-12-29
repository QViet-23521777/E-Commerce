import { INVENTORY_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
process.env.INTERNAL_SECRET = "s3cret";

import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import productRoutes from "../routes/product.route";
import { redisService } from "../services/redis.service";
import { normalizeQuery, searchProductsAdvanced } from "../services/product.services";
import { parseQuery } from "../services/search.query";
import { resetShopDirectory } from "../services/shop.directory";
import { makeInventory, makeProduct } from "./helpers/fixtures";

const SHOPS = [
  { id: "s1", name: "harbor market" },
  { id: "s2", name: "Tiệm Đồ Xưa" },
];
let shopReply: () => Promise<Response>;
let asked: { url: string; secret: string | null }[];

const add = async (name: string, type: string, description = "d", sellerId = "s9", over = {}) => {
  const p = await makeProduct({ name, normalize: normalizeQuery(name), type, description, ...over });
  await makeInventory(p.id, sellerId);
};

before(setupTestDb);
beforeEach(async () => {
  await resetTables(...INVENTORY_TABLES);
  resetShopDirectory();
  asked = [];
  shopReply = async () => Response.json({ success: true, data: SHOPS });
  mock.method(console, "error", () => {});
  mock.method(globalThis, "fetch", (async (url: string | URL, init?: RequestInit) => {
    asked.push({ url: String(url), secret: new Headers(init?.headers).get("x-internal-secret") });
    return shopReply();
  }) as typeof fetch);
  await add("iPhone 13 Pro", "Electronics", "A smartphone by Apple");
  await add("Oppo A57", "Electronics", "Mid-range smartphone");
  await add("Rolex Datejust", "Electronics", "Iconic timepiece");
  await add("Women's Wrist Watch", "Electronics");
  await add("Nike Baseball Cleats", "Fashion");
  await add("Man Plaid Shirt", "Fashion", "d", "s1");
  await add("Điện thoại Đỏ", "Electronics");
  await add("Table Lamp", "Decor", "d", "s2");
  await add("Beef Steak", "Kitchenware");
  await add("Sale 50% off", "Other");
});
afterEach(() => mock.restoreAll());
after(teardownTestDb);
after(() => redisService.disconnect());

const names = async (q: string, over = {}) =>
  ((await searchProductsAdvanced({ q, limit: 48, ...over })).items as any[]).map((i) => i.name as string);
const same = async (queries: string[], expected: string[]) => {
  for (const q of queries) assert.deepEqual((await names(q)).sort(), [...expected].sort(), q);
};

test("accents, case and spaces make no difference", async () => {
  await same(["iphone 13", "iphone13", "  IPHONE   13 ", "i phone 13", "iphone13pro"], ["iPhone 13 Pro"]);
  await same(["đồng hồ", "dong ho", "ĐỒNG HỒ", "dongho", "đồnghồ", "dong  ho "], ["Rolex Datejust", "Women's Wrist Watch"]);
  // Decomposed accents (macOS / iOS keyboards).
  await same(["đồng hồ".normalize("NFD")], ["Rolex Datejust", "Women's Wrist Watch"]);
  await same(["dien thoai do", "điện thoại đỏ"], ["Điện thoại Đỏ"]);
});

test("Vietnamese finds English names and the other way round", async () => {
  const phones = ["iPhone 13 Pro", "Oppo A57", "Điện thoại Đỏ"];
  await same(["điện thoại", "dienthoai", "phone", "smartphone"], phones);
  await same(["áo", "shirt"], ["Man Plaid Shirt"]);
  await same(["giày nike", "giaynike", "nike giay"], ["Nike Baseball Cleats"]);
  await same(["thịt bò", "beef"], ["Beef Steak"]);
  assert.deepEqual(await names("tea"), [], "tea is not in steak");
});

test("typed accents tell apart words that look alike without them", async () => {
  await add("Black Belt", "Fashion");
  await add("Dog Food", "Kitchenware");
  await same(["đèn"], ["Table Lamp"]);
  await same(["đen"], ["Black Belt"]);
  await same(["den"], ["Table Lamp", "Black Belt"]);
  await same(["chó", "con cho", "thức ăn cho chó", "thuc an cho cho"], ["Dog Food"]);
  await same(["áo cho nam", "ao cho nam"], ["Man Plaid Shirt"]);
});

test("types are found in both languages", async () => {
  await same(["trang trí", "decor", "trangtri"], ["Table Lamp"]);
  assert.equal((await names("điện tử")).length, 5);
  assert.deepEqual(await names("điện tử", { type: "Decor" }), [], "the filters still apply");
});

test("a shop name lists its products, alone or with a product word", async () => {
  await same(["harbor market", "HarborMarket", "shop harbor", "áo harbor market"], ["Man Plaid Shirt"]);
  await same(["tiệm đồ xưa", "tiem do xua", "do xua", "đèn tiệm đồ xưa"], ["Table Lamp"]);
  await same(["giày harbor market"], []);
  assert.equal(asked.length, 1, "shop names are cached");
  assert.match(asked[0].url, /\/internal\/shops$/);
  assert.equal(asked[0].secret, "s3cret");
});

test("search still works when user-service does not", async () => {
  for (const bad of [
    async () => Promise.reject(new Error("down")),
    async () => new Response("no", { status: 500 }),
    async () => Response.json({ data: "junk" }),
  ]) {
    resetShopDirectory();
    shopReply = bad as any;
    assert.deepEqual(await names("áo"), ["Man Plaid Shirt"]);
    assert.deepEqual(await names("harbor market"), []);
  }
});

test("best match first: name, type, shop, description", async () => {
  await resetTables(...INVENTORY_TABLES);
  await add("Plain D", "X", "made of zebra skin", "s9", { price: 9_000_000 });
  await add("Plain C", "X", "d", "z1");
  await add("Plain B", "Zebra");
  await add("Zebra mat", "X");
  await add("Zebra", "X");
  resetShopDirectory();
  shopReply = async () => Response.json({ data: [{ id: "z1", name: "zeb zebra" }] });
  const order = await names("zebra");
  assert.equal(order[0], "Zebra");
  assert.equal(order[1], "Zebra mat");
  assert.equal(order[4], "Plain D");
  assert.deepEqual(await names("zebra", { sort: "price_desc", limit: 1 }), ["Plain D"]);
});

test("pending products and products no shop carries stay hidden", async () => {
  await add("Secret shirt", "Fashion", "d", "s1", { status: "pending" });
  await makeProduct({ name: "Orphan shirt", type: "Fashion" });
  await same(["shirt", "secret", "orphan"].slice(0, 1), ["Man Plaid Shirt"]);
  assert.deepEqual([...(await names("secret")), ...(await names("orphan"))], []);
});

// ─── Security ───────────────────────────────────────────────────────────────
const ATTACKS = [
  "' OR '1'='1", "' OR 1=1 --", "'; DROP TABLE products; --", "\"; DELETE FROM inventories; --",
  "') UNION SELECT id, name, 1 FROM products --", "áo'); TRUNCATE products CASCADE; --",
  "'; SELECT pg_sleep(5); --", "1; COPY products TO PROGRAM 'id'", "$1", "$$; DROP TABLE products; $$",
  "{\"a\",b}", "},{", "\\", "\\'; DROP TABLE products; --", "%", "_", "%%%%", "____", ".*", "(((((", "[a-z]+",
  "\u0000", "áo\u0000'", "\ud800", "ʼ OR 1=1", "＇ OR 1=1", "../../etc/passwd", "<script>alert(1)</script>", "${7*7}", "{{7*7}}",
];

test("hostile text is only ever a search word", async () => {
  const count = async () =>
    (await getDb().execute(sql`select (select count(*) from products)::int as p, (select count(*) from inventories)::int as i`)).rows[0];
  const before = await count();
  for (const q of ATTACKS) {
    const started = Date.now();
    const found = await names(q);
    assert.ok(found.length < 10, `${JSON.stringify(q)} listed the whole catalogue`);
    assert.ok(Date.now() - started < 2000, `${JSON.stringify(q)} was slow`);
  }
  for (const q of ["%", "_", ".*", "(((((", "\\", "' --"]) assert.deepEqual(await names(q), [], q);
  assert.deepEqual(await count(), before);
});

test("patterns sent to the database hold no quote, backslash or typed wildcard", () => {
  for (const q of ATTACKS) {
    for (const u of parseQuery(q)?.units ?? []) {
      for (const p of [...u.words, ...u.description, u.inside ?? ""]) {
        assert.match(p, /^[%\s\p{L}\p{N}]*$/u);
        assert.ok(!p.replace(/^%|%$/g, "").includes("%"), p);
      }
    }
  }
});

test("very long queries are cut, not run in full", async () => {
  assert.ok(parseQuery("ab ".repeat(100_000))!.units.length <= 8);
  assert.ok(parseQuery("a".repeat(1_000_000))!.text.length <= 100);
  const started = Date.now();
  await names("áo giày ".repeat(50_000));
  assert.ok(Date.now() - started < 2000);
});

test("the route survives hostile parameters and leaks nothing", async () => {
  const app = new Hono();
  app.route("/api/products", productRoutes);
  const get = (qs: string) => app.request(`/api/products/search?${qs}`, { headers: { "x-internal-secret": "s3cret" } });
  const bad = encodeURIComponent("'; DROP TABLE products; --");
  for (const qs of [
    ...ATTACKS.map((q) => `q=${encodeURIComponent(q.replace("\ud800", "\ufffd"))}`),
    `q=shirt&sort=${bad}`, `q=shirt&type=${bad}`, `q=shirt&page=${bad}&limit=${bad}`,
    `q=shirt&minPrice=${bad}&maxPrice=1e999&minRating=NaN`, "q=shirt&page=-1&limit=999999", "q=%E0%A4%A", "q=shirt&q=%27",
  ]) {
    const res = await get(qs);
    const text = await res.text();
    assert.ok(res.status === 200 || res.status === 400, `${qs} → ${res.status}`);
    assert.doesNotMatch(text, /syntax error|select |Failed query|s3cret|sellers/i, qs);
  }
  assert.equal(((await (await get("q=shirt")).json()) as any).total, 1);
});
