import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_LOAD, planGroups, planSends, type Heading, type Queue } from "./grouping.js";

const home = (lat: number, o: Partial<Heading> = {}): Heading => ({ hubId: "q7", toHubId: null, legKind: "last_mile", points: [{ lat, lng: 106.7 }], shop: null, ...o });
const road = (toHubId: string): Heading => ({ hubId: "q7", toHubId, legKind: "transfer", points: [], shop: null });
const q = (o: Partial<Queue>): Queue => ({ parcels: [], waiting: [], loading: [], ...o });
const p = (orderId: string, h: Heading) => ({ orderId, ...h });
const w = (dispatchId: string, h: Heading, count = 1) => ({ dispatchId, count, createdAt: "", ...h });
const ids = (x: Queue) => planSends(x, 3).map((s) => s.orderIds);

test("một kiện được giao ngay một mình; kiện gần nhau đi chung, kiện xa đi riêng", () => {
  assert.deepEqual(ids(q({ parcels: [p("a", home(10.73))] })), [["a"]]);
  assert.deepEqual(ids(q({ parcels: [p("a", home(10.73)), p("b", home(10.74)), p("c", home(10.9))] })), [["a", "b"], ["c"]]);
});
test("nhóm không kéo dài thành chuỗi: mọi cặp đều phải gần nhau", () => {
  assert.deepEqual(ids(q({ parcels: [p("a", home(10.7)), p("b", home(10.72)), p("c", home(10.74))] })), [["a", "b"], ["c"]]);
});
test("không ghim vị trí thì không gom; khác kho, khác nơi đến, khác shop cũng không", () => {
  assert.equal(ids(q({ parcels: [p("a", home(0, { points: [] })), p("b", home(0, { points: [] }))] })).length, 2);
  assert.deepEqual(ids(q({ parcels: [p("a", road("dn")), p("b", road("hn")), p("c", road("dn"))] })), [["a", "c"], ["b"]]);
  const shop = (s: string | null) => home(0, { legKind: "pickup", points: [], shop: s });
  assert.deepEqual(ids(q({ parcels: [p("a", shop("x")), p("b", shop("y")), p("c", shop("x")), p("d", shop(null)), p("e", shop(null))] })), [["a", "c"], ["b"], ["d"], ["e"]]);
});
test("một lượt không quá mức máy chủ cho phép", () => {
  const many = Array.from({ length: MAX_LOAD + 5 }, (_, i) => p(`o${i}`, road("dn")));
  assert.deepEqual(ids(q({ parcels: many })).map((g) => g.length), [MAX_LOAD, 5]);
});
test("ưu tiên người đã nhận hàng cùng hướng mà chưa rời kho", () => {
  const loading = [
    { driverId: "far", driverCode: "SP-1", count: 1, ...home(10.9) },
    { driverId: "near", driverCode: "SP-2", count: 1, ...home(10.74) },
  ];
  const [s] = planSends(q({ parcels: [p("a", home(10.73))], loading }), 3);
  assert.equal(s.preferredDriverId, "near");
  assert.match(s.detail, /SP-2/);
});
test("chỉ gom lượt đang chờ khi có từ hai lượt cùng hướng và không quá tải", () => {
  assert.deepEqual(planGroups(q({ waiting: [w("1", home(10.73))] }), 3), []);
  assert.deepEqual(planGroups(q({ waiting: [w("1", home(10.73)), w("2", home(10.9)), w("3", home(10.74))] }), 3).map((g) => g.dispatchIds), [["1", "3"]]);
  assert.deepEqual(planGroups(q({ waiting: [w("1", road("dn"), 20), w("2", road("dn"), 20)] }), 3), []);
  // Lượt có 2 kiện mà chỉ 1 kiện có vị trí.
  assert.deepEqual(planGroups(q({ waiting: [w("1", home(10.73), 2), w("2", home(10.73))] }), 3), []);
});
