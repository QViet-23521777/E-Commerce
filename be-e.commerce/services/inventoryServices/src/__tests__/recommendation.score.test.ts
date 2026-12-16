import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIndex, recommend, type CatalogItem, type Signal } from "../services/recommendation.score";

const NOW = new Date("2026-12-15T00:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

/** `n` products of one group: ids "<group>0".., own names, one shared vocabulary. */
const group = (name: string, type: string, text: string, n = 20): CatalogItem[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${name}${i}`, name: `${name} model${name}${i}`, description: text, type, numPurchases: 0 }));

const phones = group("phone", "E", "smartphone camera battery");
const watches = group("watch", "E", "wristwatch dial strap");
const shirts = group("shirt", "F", "cotton sleeve collar");
const chairs = group("chair", "D", "wooden seat furniture");
const CATALOG = [...phones, ...watches, ...shirts, ...chairs];

const seen = (productId: string, over: Partial<Signal> = {}): Signal => ({ activity: "view", productId, count: 1, lastAt: NOW, ...over });
const run = (signals: Signal[], o: { items?: CatalogItem[]; exclude?: string[]; sellable?: string[]; limit?: number } = {}) => {
  const items = o.items ?? CATALOG;
  return recommend(buildIndex(items), {
    signals,
    exclude: new Set(o.exclude ?? []),
    sellable: new Set(o.sellable ?? items.map((p) => p.id)),
    limit: o.limit ?? 12,
    now: NOW,
  });
};
const of = (ids: string[], name: string) => ids.filter((id) => id.startsWith(name)).length;
const views = (name: string, n: number, over: Partial<Signal> = {}) => Array.from({ length: n }, (_, i) => seen(`${name}${i}`, over));

test("tastes inside one broad type are told apart", () => {
  const ids = run(views("phone", 3));
  assert.equal(ids.length, 12);
  assert.equal(of(ids, "phone"), 12);
});

test("two equal interests share the places", () => {
  const ids = run([...views("phone", 5), ...views("shirt", 5)]);
  assert.deepEqual([of(ids, "phone"), of(ids, "shirt")], [6, 6]);
});

test("one stray view gets a place or two, after the main interest", () => {
  const ids = run([...views("phone", 7), seen("chair0")]);
  const n = of(ids, "chair");
  assert.ok(n >= 1 && n <= 2, `chairs: ${n}`);
  assert.ok(ids[0].startsWith("phone"));
});

test("old interest fades", () => {
  const ids = run([...views("shirt", 5, { lastAt: ago(42) }), ...views("phone", 5)]);
  assert.ok(of(ids, "shirt") <= 2, `shirts: ${of(ids, "shirt")}`);
});

test("a purchase weighs more than a view, a click less", () => {
  const bought = run([seen("phone0", { activity: "buy" }), seen("shirt0")]);
  assert.deepEqual([of(bought, "phone"), of(bought, "shirt")], [9, 3]);
  const clicked = run([seen("phone0", { activity: "click" }), seen("shirt0")]);
  assert.deepEqual([of(clicked, "phone"), of(clicked, "shirt")], [4, 8]);
});

test("the bought product is left out, similar ones are not, not even a namesake", () => {
  const namesake = { ...phones[0], id: "phoneTwin" };
  const ids = run([seen("phone0", { activity: "buy" })], { items: [...CATALOG, namesake], exclude: ["phone0"] });
  assert.ok(!ids.includes("phone0"));
  assert.ok(ids.includes("phoneTwin"));
  assert.equal(of(ids, "phone"), 12);
});

test("other shops' copies of what the user already saw come last, each name once", () => {
  const twins = phones.slice(0, 5).flatMap((p) => [{ ...p, id: `twin-${p.id}-a` }, { ...p, id: `twin-${p.id}-b` }]);
  const ids = run(views("phone", 5), { items: [...CATALOG, ...twins], exclude: views("phone", 5).map((s) => s.productId!) });
  assert.equal(ids.length, 12);
  assert.deepEqual(ids.map((id) => id.startsWith("twin")), [...Array(7).fill(false), ...Array(5).fill(true)]);
});

test("nothing excluded or unsellable appears", () => {
  const sellable = CATALOG.map((p) => p.id).filter((id) => id !== "phone5");
  const ids = run(views("phone", 3), { exclude: ["phone0", "phone1", "phone2"], sellable });
  assert.equal(ids.length, 12);
  for (const id of ["phone0", "phone1", "phone2", "phone5"]) assert.ok(!ids.includes(id), id);
});

test("one product name is shown once", () => {
  const twins = phones.flatMap((p) => [p, { ...p, id: `${p.id}-b` }]);
  const ids = run([seen("phone0")], { items: [...twins, ...chairs] });
  const names = ids.map((id) => id.replace("-b", ""));
  assert.equal(new Set(names).size, names.length);
});

test("a search alone is enough, with or without Vietnamese accents", () => {
  const items = [...CATALOG, ...group("dh", "E", "Đồng hồ đeo tay")];
  for (const keyword of ["dong ho", "Đồng hồ"]) {
    const ids = run([{ activity: "search", keyword, count: 1, lastAt: NOW }], { items });
    assert.equal(of(ids, "dh"), 12, keyword);
  }
});

test("signals that match nothing give no recommendations", () => {
  assert.deepEqual(run([]), []);
  assert.deepEqual(run([{ activity: "search", keyword: "zzzz", count: 1, lastAt: NOW }, seen("gone")]), []);
});

test("many small interests, none reaching 10%, still fill the list", () => {
  const items = Array.from({ length: 12 }, (_, i) => group(`g${i}x`, `T${i}`, `topic${i}`, 5)).flat();
  const ids = run(Array.from({ length: 12 }, (_, i) => seen(`g${i}x0`)), { items });
  assert.equal(ids.length, 12);
});

test("one interest just over 10% does not push out many others just under it", () => {
  const items = Array.from({ length: 11 }, (_, i) => group(`g${i}x`, `T${i}`, `topic${i}`)).flat();
  const ids = run(Array.from({ length: 11 }, (_, i) => seen(`g${i}x0`, { count: i === 0 ? 2 : 1 })), { items });
  assert.equal(ids.length, 12);
  assert.equal(new Set(ids.map((id) => id.split("x")[0])).size, 11, ids.join(" "));
});

test("a stray view among several interests still gets no place", () => {
  const items = Array.from({ length: 8 }, (_, i) => group(`g${i}x`, `T${i}`, `topic${i}`)).flat();
  const signals = Array.from({ length: 8 }, (_, i) => seen(`g${i}x0`, i === 7 ? { activity: "click", lastAt: ago(28) } : {}));
  assert.equal(of(run(signals, { items }), "g7x"), 0);
});

test("free places go to other types when the liked one runs out", () => {
  const sellable = ["phone1", "phone2", ...[...shirts, ...chairs].map((p) => p.id)];
  const ids = run([seen("phone0")], { sellable });
  assert.equal(ids.length, 12);
  assert.deepEqual(ids.slice(0, 2).sort(), ["phone1", "phone2"]);
});

test("limit is respected", () => {
  assert.equal(run([...views("phone", 3), ...views("shirt", 3)], { limit: 1 }).length, 1);
});

test("between equally similar products the better seller comes first", () => {
  const items = phones.map((p) => ({ ...p, numPurchases: p.id === "phone9" ? 500 : 1 }));
  assert.equal(run([seen("phone0")], { items, exclude: ["phone0"] })[0], "phone9");
});

test("a product without a type can be a signal and a result", () => {
  const items = [...group("misc", "", "gizmo").map((p) => ({ ...p, type: null })), ...chairs];
  assert.equal(of(run([seen("misc0")], { items }), "misc"), 12);
});
