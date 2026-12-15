// Does the recommendation feature behave correctly, end to end?
//   node --test be-e.commerce/scripts/reco-eval/behaviour.test.mjs
// Needs Docker and the project's ecommerce-postgres container (read only).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIVITY, GATEWAY, INVENTORY, calls, fe, limiter, loadCatalog, purchase, redis, signIn, sql, startStack, stopStack, tokenFor, view,
} from "./stack.mjs";

// Expected behaviour the code does not have yet (found 2026-12-15). These run
// and report their failure without failing the suite; once fixed, use test().
const knownDefect = (name, fn) => test(name, { todo: "known defect" }, fn);

let catalog;
const of = (type) => catalog.filter((p) => p.type === type);
const ids = (items) => items.map((p) => p.id);
const typesOf = (items) => [...new Set(items.map((p) => p.type))];
const recommendFor = (userId, events) =>
  fetch(`${INVENTORY}/api/products/recommend/${userId}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId, events }),
  }).then((r) => r.json());

before(async () => {
  await startStack();
  catalog = loadCatalog();
});
after(stopStack);

// ─── The basics ─────────────────────────────────────────────────────────────
test("recently viewed: newest first, no repeats", async () => {
  signIn("basic-1");
  const [a, b, c] = of("Fashion");
  for (const p of [a, b, a, c]) await view(p.id);
  assert.deepEqual(ids(await fe.fetchRecentlyViewed("basic-1")), [c.id, a.id, b.id]);
});

test("a guest is not tracked", async () => {
  signIn(null);
  const before = calls.length;
  await view(of("Fashion")[0].id);
  assert.equal(calls.length, before);
});

test("a new user gets no personal rail (home page falls back to Just for You)", async () => {
  signIn("basic-new");
  assert.deepEqual(await fe.fetchRecommendedForYou("basic-new", 12), []);
});

test("recommendations follow the viewed category", async () => {
  signIn("basic-2");
  for (const p of of("Kitchenware").slice(40, 43)) await view(p.id);
  const recs = await fe.fetchRecommendedForYou("basic-2", 12);
  assert.ok(recs.length > 0);
  assert.deepEqual(typesOf(recs), ["Kitchenware"]);
});

knownDefect("a purchased product is not recommended again", async () => {
  signIn("basic-3");
  const [bought] = of("Decor"); // first by id = first in the category list
  await view(of("Decor")[30].id);
  assert.ok(ids(await fe.fetchRecommendedForYou("basic-3", 12)).includes(bought.id));
  await purchase("basic-3", bought.id);
  assert.ok(!ids(await fe.fetchRecommendedForYou("basic-3", 12)).includes(bought.id));
});

knownDefect("also bought: ranked by co-purchase, without the product itself", async () => {
  const [x, y, z] = of("Electronics").slice(60);
  for (const [user, ...bag] of [["co-1", x, y, z], ["co-2", x, y]]) {
    signIn(user);
    await purchase(user, ...ids(bag));
  }
  assert.deepEqual(ids(await fe.fetchAlsoBought(x.id)), [y.id, z.id]);
});

// ─── Ranking ────────────────────────────────────────────────────────────────
knownDefect("the category list behind the rail puts best sellers first", async () => {
  const { items } = await fetch(`${GATEWAY}/api/products/top/type/Electronics`).then((r) => r.json());
  const sold = items.map((p) => p.numPurchases);
  const best = of("Electronics").map((p) => p.sold).sort((a, b) => b - a).slice(0, sold.length);
  assert.deepEqual(sold, best);
});

knownDefect("two equally viewed categories both appear", async () => {
  signIn("rank-2");
  for (let i = 20; i < 25; i++) {
    await view(of("Fashion")[i].id);
    await view(of("Electronics")[i].id);
  }
  const recs = await fe.fetchRecommendedForYou("rank-2", 12);
  const fashion = recs.filter((p) => p.type === "Fashion").length;
  assert.ok(fashion >= 4 && fashion <= 8, `Fashion ${fashion}/${recs.length}`);
});

knownDefect("one stray click does not outrank the main interest", async () => {
  signIn("rank-3");
  for (const p of of("Electronics").slice(30, 37)) await view(p.id);
  await view(of("Decor")[10].id);
  const recs = await fe.fetchRecommendedForYou("rank-3", 12);
  const main = recs.filter((p) => p.type === "Electronics").length;
  assert.ok(main > recs.length / 2, `Electronics ${main}/${recs.length}`);
});

knownDefect("users with different tastes inside a category get different products", async () => {
  const recs = {};
  for (const sub of ["smartphones", "womens-watches"]) {
    signIn(`taste-${sub}`);
    for (const p of catalog.filter((p) => p.sub === sub).slice(-6)) await view(p.id);
    recs[sub] = ids(await fe.fetchRecommendedForYou(`taste-${sub}`, 12));
  }
  assert.notDeepEqual(recs.smartphones, recs["womens-watches"]);
});

knownDefect("the requested number of products reaches the category list", async () => {
  const { items } = await fetch(`${GATEWAY}/api/products/top/type/Electronics?limit=12`).then((r) => r.json());
  assert.equal(items.length, 12);
});

// ─── Signals ────────────────────────────────────────────────────────────────
knownDefect("searches influence the recommendations", async () => {
  signIn("signal-search");
  await fe.trackActivity("search", { keyword: "iphone" });
  const recent = await fetch(`${ACTIVITY}/api/activities/recent/signal-search`).then((r) => r.json());
  assert.equal(recent.data.searches.length, 1, "the search itself is stored");
  assert.ok((await fe.fetchRecommendedForYou("signal-search", 12)).length > 0);
});

knownDefect("a purchase stays excluded after 100 more views", async () => {
  signIn("signal-old");
  const [bought] = of("Kitchenware");
  await purchase("signal-old", bought.id);
  const others = of("Kitchenware").slice(100, 200);
  for (const p of others) await view(p.id);
  assert.ok(!ids(await fe.fetchRecommendedForYou("signal-old", 12)).includes(bought.id));
});

knownDefect("history in Postgres still feeds the rail when the Redis copy is gone", async () => {
  signIn("signal-redis");
  for (const p of of("Fashion").slice(50, 55)) await view(p.id);
  assert.equal(sql("activity", "select count(*) from user_activities where user_id = 'signal-redis';")[0][0], "5");
  redis("del", "activity:signal-redis"); // what its 7-day TTL does
  assert.ok((await fe.fetchRecommendedForYou("signal-redis", 12)).length > 0);
});

knownDefect("a view after a purchase does not shorten how long the purchase is kept", async () => {
  signIn("signal-ttl");
  await purchase("signal-ttl", of("Fashion")[0].id);
  const days = () => Number(redis("ttl", "activity:signal-ttl")) / 86400;
  assert.ok(days() > 29);
  await view(of("Fashion")[1].id);
  assert.ok(days() > 29, `now ${days().toFixed(1)} days`);
});

knownDefect("events survive a failed database write", async () => {
  signIn("signal-dbfail");
  sql("activity", "alter table user_activities rename to user_activities_off;");
  await view(of("Fashion")[0].id);
  sql("activity", "alter table user_activities_off rename to user_activities;");
  await fe.flushActivities("signal-dbfail");
  assert.equal((await fe.fetchActivityHistory("signal-dbfail")).length, 1);
});

// ─── inventory-service's own engine (POST /recommend/:userId) ───────────────
knownDefect("backend engine: every viewed category contributes", async () => {
  // Electronics ids lie after some Kitchenware ids; view the late one first.
  const late = of("Electronics").at(-1);
  const early = of("Decor").find((p) => p.id < late.id);
  const ev = (p) => ({ activity: "view", productId: p.id });
  const alone = await recommendFor("be-1", [ev(early)]);
  const after = await recommendFor("be-1", [ev(late), ev(early)]);
  const decor = (r) => r.items.filter((p) => p.type === "Decor").map((p) => p._id).sort();
  assert.ok(decor(alone).length > 0);
  assert.deepEqual(decor(after), decor(alone));
});

knownDefect("backend engine: ranking is not just the price", async () => {
  const pick = ["Electronics", "Kitchenware", "Fashion", "Decor", "Other"].map((t) => of(t)[5]);
  const { items } = await recommendFor("be-2", pick.map((p) => ({ activity: "view", productId: p.id })));
  const prices = items.map((p) => p.price);
  assert.notDeepEqual(prices, [...prices].sort((a, b) => b - a));
});

knownDefect("backend engine: a purchase leads to products related to it", async () => {
  const bought = of("Decor")[3];
  const { items } = await recommendFor("be-3", [{ activity: "buy", productId: bought.id }]);
  const same = items.filter((p) => p.type === "Decor").length;
  assert.ok(same >= items.length / 2, `Decor ${same}/${items.length}`);
});

knownDefect("backend engine: a new batch adds to the stored result, not replaces it", async () => {
  const ev = (type) => [{ activity: "view", productId: of(type)[5].id }];
  await recommendFor("be-4", ev("Fashion"));
  await recommendFor("be-4", ev("Decor"));
  const { data } = await fetch(`${INVENTORY}/api/redis/recommendations/be-4`).then((r) => r.json());
  assert.deepEqual([...data.types].sort(), ["Decor", "Fashion"]);
});

// ─── Privacy and load ───────────────────────────────────────────────────────
test("a visitor without a token cannot read someone's recent activity", async () => {
  signIn("private-1");
  await view(of("Fashion")[0].id);
  const r = await fetch(`${GATEWAY}/api/activities/recent/private-1`);
  assert.equal(r.status, 401, `got ${r.status}: ${(await r.text()).slice(0, 120)}`);
});

test("another signed-in user cannot read my history", async () => {
  signIn("private-2");
  await view(of("Fashion")[0].id);
  const r = await fetch(`${GATEWAY}/api/activities/history/private-2`, { headers: { authorization: `Bearer ${tokenFor("intruder")}` } });
  assert.equal(r.status, 403, `got ${r.status}`);
});

knownDefect("five home page loads in a minute stay under the gateway rate limit", async () => {
  signIn("load-1");
  await purchase("load-1", ...ids(of("Fashion").slice(60, 70)));
  for (const p of of("Electronics").slice(60, 70)) await view(p.id);
  calls.length = 0;
  limiter.realistic = true;
  try {
    for (let i = 0; i < 5; i++)
      await Promise.allSettled([fe.fetchRecommendedForYou("load-1", 12), fe.fetchRecentlyViewed("load-1", 10)]);
  } finally {
    limiter.realistic = false;
  }
  const limited = calls.filter((c) => c[2] === 429).length;
  assert.equal(limited, 0, `${limited} of ${calls.length} calls got 429 (${calls.length / 5} calls per load)`);
});
