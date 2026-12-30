import assert from "node:assert/strict";
import { test } from "node:test";
import { expectedSoon, planForecast, type History, type HubForecast } from "./forecast.js";

/** 20 ngày, mỗi giờ một kiện mỗi ngày, riêng 18-20 giờ mỗi giờ 4 kiện. */
const history = (o: Partial<History> = {}): History => {
  const byHour = Array.from({ length: 24 }, (_, h) => (h >= 18 && h <= 20 ? 80 : 20));
  return { days: 20, span: 20, total: byHour.reduce((a, b) => a + b, 0), byHour, ...o };
};
const hub = (o: Partial<HubForecast> = {}): HubForecast => ({
  hubId: "h1", hubName: "Kho A", toBuyer: 2, onward: 1, pickup: 1, shipperRoom: 5, truckRoom: 5, lacks: null, history: history(), ...o,
});

test("trước giờ cao điểm thì đoán số kiện của 3 giờ tới, giờ thường thì không", () => {
  assert.equal(expectedSoon(history(), 17), 12);
  assert.equal(expectedSoon(history(), 8), 0);
});

test("giờ cao điểm qua nửa đêm vẫn tính đúng", () => {
  const byHour = Array.from({ length: 24 }, (_, h) => (h === 23 || h <= 1 ? 100 : 10));
  assert.equal(expectedSoon(history({ byHour, total: 510 }), 22), 15);
});

test("chưa đủ ngày hoặc chưa đủ kiện thì không đoán", () => {
  assert.equal(expectedSoon(null, 17), 0);
  assert.equal(expectedSoon(history({ days: 13 }), 17), 0);
  assert.equal(expectedSoon(history({ total: 199 }), 17), 0);
});

test("chỉ báo kho đang thiếu; giờ cao điểm chỉ tính khi được bật", () => {
  const hubs = [hub(), hub({ hubId: "h2", lacks: "shipper", history: null })];
  assert.deepEqual(planForecast(hubs, 17, false), [{ hubId: "h2", expected: 0 }]);
  assert.deepEqual(planForecast(hubs, 17, true), [{ hubId: "h1", expected: 12 }, { hubId: "h2", expected: 0 }]);
  assert.deepEqual(planForecast([hub({ shipperRoom: 50 })], 17, true), []);
});
