import assert from "node:assert/strict";
import { test } from "node:test";
import { adviceFor, planLate, type LateParcel } from "./late.js";

const parcel = (o: Partial<LateParcel> = {}): LateParcel => ({
  orderId: "11111111-2222-3333-4444-abcdef123456", hubId: "h1", status: "at_hub", daysLate: 1, mode: "last_mile",
  attempts: 0, driverCode: null, driverDone: false, dispatch: null, ...o,
});

test("mỗi kho một lời báo, kiện muộn nhất đứng đầu, mã giống trang kho", () => {
  const notes = planLate([parcel(), parcel({ orderId: "aaaaaaaa-22222222", daysLate: 4 }), parcel({ orderId: "b", hubId: "h2" })]);
  assert.deepEqual(notes.map((n) => [n.hubId, n.orderIds.length]), [["h1", 2], ["h2", 1]]);
  assert.match(notes[0].detail, /^#22222222 muộn 4 ngày: .*\n#ef123456 muộn 1 ngày: /);
});

test("mỗi tình huống một lời khuyên khác nhau", () => {
  const all = [
    adviceFor(parcel()),
    adviceFor(parcel({ attempts: 2 })),
    adviceFor(parcel({ attempts: 3 })),
    adviceFor(parcel({ dispatch: "waiting" })),
    adviceFor(parcel({ dispatch: "offering" })),
    adviceFor(parcel({ driverCode: "SP-1" })),
    adviceFor(parcel({ status: "created", mode: "road" })),
    adviceFor(parcel({ status: "in_transit", mode: "road", driverCode: "XT-1" })),
    adviceFor(parcel({ status: "in_transit", mode: "road", driverCode: "XT-1", driverDone: true })),
    adviceFor(parcel({ status: "in_transit", mode: "air" })),
    adviceFor(parcel({ mode: "air" })),
    adviceFor(parcel({ mode: "sea" })),
    adviceFor(parcel({ status: "in_customs", mode: "road" })),
    adviceFor(parcel({ status: "out_for_delivery", driverCode: "SP-1" })),
  ];
  assert.equal(new Set(all).size, all.length);
});

test("rất nhiều kiện muộn vẫn vừa giới hạn của máy chủ", () => {
  const [n] = planLate(Array.from({ length: 130 }, (_, i) => parcel({ orderId: `don-hang-so-${i}-xxxxxxxx`, attempts: 3 })));
  assert.equal(n.orderIds.length, 100);
  assert.ok(n.detail.length <= 2000, String(n.detail.length));
  assert.match(n.detail, /Và 85 kiện nữa/);
});
