import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeText, matchHub, HubRef } from "../routing/match";
import { shortestPath, Edge } from "../routing/dijkstra";
import { planRoute, computeEta } from "../routing/plan";

// Fixtures mirror src/db/seed.ts (hub id == code for readability).
const mk = (code: string, type: HubRef["type"], provinceKeys: string[], country = "VN"): HubRef => ({
  id: code,
  code,
  type,
  country,
  provinceKeys,
  handlingMin: type === "sorting" ? 90 : type === "customs" ? 240 : 60,
});
const HUBS: HubRef[] = [
  mk("HCM-Q7", "delivery", ["ho chi minh", "hcm", "tphcm", "sai gon", "saigon"]),
  mk("HCM-SORT", "sorting", []),
  mk("BD", "delivery", ["binh duong", "thu dau mot"]),
  mk("DNAI", "delivery", ["dong nai", "bien hoa"]),
  mk("VT", "delivery", ["vung tau", "ba ria"]),
  mk("CT", "delivery", ["can tho"]),
  mk("DN-SORT", "sorting", []),
  mk("DN", "delivery", ["da nang"]),
  mk("HUE", "delivery", ["hue", "thua thien"]),
  mk("NT", "delivery", ["nha trang", "khanh hoa"]),
  mk("BMT", "delivery", ["buon ma thuot", "dak lak"]),
  mk("HN-SORT", "sorting", []),
  mk("HN-CG", "delivery", ["ha noi", "hanoi", "hn"]),
  mk("HP", "delivery", ["hai phong"]),
  mk("VINH", "delivery", ["tp vinh", "thanh pho vinh", "nghe an"]),
  mk("CN-GZ", "pickup", ["guangzhou", "quang chau trung quoc"], "CN"),
  mk("CN-SZ", "pickup", ["shenzhen", "tham quyen trung quoc"], "CN"),
  mk("KR-SEL", "pickup", ["seoul"], "KR"),
  mk("JP-TYO", "pickup", ["tokyo"], "JP"),
  mk("CUS-HAN", "customs", []),
  mk("CUS-SGN", "customs", []),
  mk("CUS-HPH", "customs", []),
];
const LINKS: [string, string, "road" | "air" | "sea", number][] = [
  ["HCM-Q7", "HCM-SORT", "road", 45],
  ["BD", "HCM-SORT", "road", 60],
  ["DNAI", "HCM-SORT", "road", 60],
  ["VT", "HCM-SORT", "road", 120],
  ["CT", "HCM-SORT", "road", 210],
  ["DN", "DN-SORT", "road", 30],
  ["HUE", "DN-SORT", "road", 150],
  ["NT", "DN-SORT", "road", 540],
  ["BMT", "DN-SORT", "road", 600],
  ["HN-CG", "HN-SORT", "road", 40],
  ["HP", "HN-SORT", "road", 120],
  ["VINH", "HN-SORT", "road", 330],
  ["HCM-SORT", "DN-SORT", "road", 900],
  ["DN-SORT", "HN-SORT", "road", 840],
  ["HCM-SORT", "HN-SORT", "air", 130],
  ["CN-GZ", "CUS-HAN", "air", 150],
  ["CN-SZ", "CUS-HPH", "sea", 2880],
  ["KR-SEL", "CUS-SGN", "air", 330],
  ["JP-TYO", "CUS-HAN", "air", 330],
  ["CUS-HAN", "HN-SORT", "road", 45],
  ["CUS-SGN", "HCM-SORT", "road", 30],
  ["CUS-HPH", "HN-SORT", "road", 120],
];
const EDGES: Edge[] = LINKS.flatMap(([a, b, mode, durationMin]) => [
  { from: a, to: b, mode, durationMin },
  { from: b, to: a, mode, durationMin },
]);
const byCode = new Map(HUBS.map((h) => [h.code, h]));
const hub = (c: string) => byCode.get(c)!;

test("normalizeText strips Vietnamese marks", () =>
  assert.equal(normalizeText("  Thành phố Hồ Chí Minh "), "thanh pho ho chi minh"));

test("matchHub finds the province in a free-text address", () => {
  assert.equal(matchHub(["TP.HCM", "12 Lê Lợi"], HUBS).code, "HCM-Q7");
  assert.equal(matchHub(["Hà Nội", "Cầu Giấy"], HUBS).code, "HN-CG");
  assert.equal(matchHub(["Biên Hòa"], HUBS).code, "DNAI");
});

test("matchHub is not fooled by street and ward names", () => {
  assert.equal(matchHub(["TP.HCM", "Vĩnh Lộc, Bình Chánh"], HUBS).code, "HCM-Q7");
  assert.equal(matchHub(["Hồ Chí Minh", "45 Nguyễn Huệ"], HUBS).code, "HCM-Q7");
  assert.equal(matchHub(["TP.HCM", "12 Nguyễn Huệ, Quận 1, TP.HCM"], HUBS).code, "HCM-Q7");
  // keys match whole words only
  assert.equal(matchHub(["Nhà Nội Thất"], HUBS).code, "HCM-Q7");
  assert.equal(matchHub(["Phường Hưng Thịnh hn1x"], HUBS).code, "HCM-Q7");
});

test("matchHub never returns a sorting hub and falls back to HCM-Q7", () => {
  assert.equal(matchHub([""], HUBS).code, "HCM-Q7");
  assert.equal(matchHub(["Mars"], HUBS).code, "HCM-Q7");
  assert.equal(matchHub([], HUBS).code, "HCM-Q7");
  assert.equal(matchHub(["Mars"], HUBS, "HN-CG").code, "HN-CG");
  const withSortKey = [...HUBS, mk("X-SORT", "sorting", ["atlantis"])];
  assert.equal(matchHub(["Atlantis"], withSortKey).code, "HCM-Q7");
});

test("matchHub falls back to the delivery hub nearest the pin when the text names no province", () => {
  const at = (code: string, lat: number, lng: number, type: HubRef["type"] = "delivery"): HubRef => ({
    ...mk(code, type, code === "HCM-Q7" ? ["ho chi minh"] : code === "DNAI" ? ["dong nai"] : []),
    lat,
    lng,
  });
  const hs = [
    at("HCM-Q7", 10.7329, 106.7217),
    at("HCM-SORT", 10.85, 106.77, "sorting"),
    at("DNAI", 10.9574, 106.8426),
    at("CN-GZ", 23.13, 113.26, "pickup"),
  ];
  // Dầu Giây, Đồng Nai, typed as "1": nearer Biên Hòa than Quận 7.
  const pin = { lat: 10.9776, lng: 107.1081 };
  assert.equal(matchHub(["1", "1"], hs, "HCM-Q7", { vnOnly: true, near: pin }).code, "DNAI");
  // A named province still wins over the pin.
  assert.equal(matchHub(["Hồ Chí Minh"], hs, "HCM-Q7", { vnOnly: true, near: pin }).code, "HCM-Q7");
  // Without a pin the old fallback stays.
  assert.equal(matchHub(["1"], hs, "HCM-Q7", { vnOnly: true }).code, "HCM-Q7");
  // Only delivery hubs: a sorting or pickup hub next to the pin is never chosen.
  assert.equal(matchHub(["1"], hs, "HCM-Q7", { vnOnly: true, near: { lat: 10.85, lng: 106.77 } }).code, "HCM-Q7");
});

test("matchHub prefers the longest key within one candidate", () => {
  const hs = [mk("A", "delivery", ["thanh pho"]), mk("B", "delivery", ["thanh pho vinh"])];
  assert.equal(matchHub(["Thành phố Vinh"], hs, "A").code, "B");
});

test("shortestPath prefers the air link HCM→HN", () => {
  const path = shortestPath(EDGES, "HCM-Q7", "HN-CG")!;
  assert.deepEqual(
    path.map((e) => [e.from, e.to, e.mode]),
    [
      ["HCM-Q7", "HCM-SORT", "road"],
      ["HCM-SORT", "HN-SORT", "air"],
      ["HN-SORT", "HN-CG", "road"],
    ],
  );
});

test("shortestPath returns [] for the same hub and null when unreachable", () => {
  assert.deepEqual(shortestPath(EDGES, "BD", "BD"), []);
  assert.equal(shortestPath(EDGES, "BD", "NOWHERE"), null);
  assert.equal(shortestPath([{ from: "A", to: "B", mode: "road", durationMin: 1 }], "B", "A"), null);
});

test("planRoute for one city has two legs", () => {
  const legs = planRoute(hub("HCM-Q7"), hub("HCM-Q7"), EDGES);
  assert.deepEqual(
    legs.map((l) => [l.seq, l.mode, l.plannedMin]),
    [
      [1, "road", 120],
      [2, "last_mile", 180],
    ],
  );
});

test("planRoute throws NO_ROUTE when unreachable", () => {
  assert.throws(() => planRoute(hub("HCM-Q7"), hub("HN-CG"), []), /NO_ROUTE/);
});

test("computeEta adds remaining legs and hub handling", () => {
  const legs = planRoute(hub("HCM-Q7"), hub("HN-CG"), EDGES);
  assert.deepEqual(
    legs.map((l) => l.plannedMin),
    [120, 45, 130, 40, 180],
  );
  const hubsById = new Map(HUBS.map((h) => [h.id, h]));
  const now = new Date("2026-01-01T00:00:00Z");
  assert.equal(computeEta(now, legs, 1, hubsById).getTime(), now.getTime() + 815 * 60_000);
  assert.equal(computeEta(now, legs, 3, hubsById).getTime(), now.getTime() + 500 * 60_000);
});

test("'Quảng Châu, Trung Quốc' matches CN-GZ; 'Shenzhen, China' matches CN-SZ; a Bắc Giang commune does not match CN-GZ", () => {
  assert.equal(matchHub(["Quảng Châu, Trung Quốc"], HUBS).code, "CN-GZ");
  assert.equal(matchHub(["Shenzhen, China"], HUBS).code, "CN-SZ");
  assert.notEqual(matchHub(["xã Quảng Châu, Bắc Giang"], HUBS).code, "CN-GZ");
});

test("an unknown foreign city falls back to HCM-Q7", () => {
  assert.equal(matchHub(["Bangkok, Thailand"], HUBS).code, "HCM-Q7");
});

test("vnOnly never returns a foreign hub even for 'Seoul'", () => {
  assert.equal(matchHub(["Seoul, Korea"], HUBS).code, "KR-SEL");
  assert.equal(matchHub(["Seoul"], HUBS, "HCM-Q7", { vnOnly: true }).code, "HCM-Q7");
});

test("a foreign hub matches only when the country is named", () => {
  assert.equal(matchHub(["Seoul BBQ, Hà Nội"], HUBS).code, "HN-CG");
  assert.notEqual(matchHub(["12 Tokyo Mart, Cầu Giấy"], HUBS).code, "JP-TYO");
  assert.equal(matchHub(["Tokyo Mart"], HUBS).code, "HCM-Q7");
  // regression guards
  assert.equal(matchHub(["Seoul BBQ, 5 Lê Lợi, Hồ Chí Minh"], HUBS).code, "HCM-Q7");
  assert.equal(matchHub(["1 Shibuya, Tokyo, Nhật Bản"], HUBS).code, "JP-TYO");
  assert.equal(matchHub(["Gangnam, Seoul, Korea"], HUBS).code, "KR-SEL");
  assert.equal(matchHub(["Tianhe, Guangzhou, China"], HUBS).code, "CN-GZ");
  assert.equal(matchHub(["Tianhe, Guangzhou, Guangdong"], HUBS).code, "CN-GZ");
});

test("customs and sorting hubs are never matched", () => {
  const hs = [...HUBS, mk("CUS-X", "customs", ["atlantis"])];
  assert.equal(matchHub(["Atlantis"], hs).code, "HCM-Q7");
});

test("CN-GZ → HN-CG plans CN-GZ→CUS-HAN (air) → HN-SORT → HN-CG", () => {
  const legs = planRoute(hub("CN-GZ"), hub("HN-CG"), EDGES);
  assert.deepEqual(
    legs.map((l) => [l.fromHubId, l.toHubId, l.mode]),
    [
      [null, "CN-GZ", "road"],
      ["CN-GZ", "CUS-HAN", "air"],
      ["CUS-HAN", "HN-SORT", "road"],
      ["HN-SORT", "HN-CG", "road"],
      ["HN-CG", null, "last_mile"],
    ],
  );
});

test("CN-SZ → HN-CG goes by sea through CUS-HPH", () => {
  const legs = planRoute(hub("CN-SZ"), hub("HN-CG"), EDGES);
  assert.deepEqual(
    legs.slice(1, 3).map((l) => [l.fromHubId, l.toHubId, l.mode]),
    [
      ["CN-SZ", "CUS-HPH", "sea"],
      ["CUS-HPH", "HN-SORT", "road"],
    ],
  );
});
