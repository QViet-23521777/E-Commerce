import { test } from "node:test";
import assert from "node:assert/strict";
import { canDispatchTogether, changedFields, chunk, clock, groupParcels, logText, parcelActions, remainingMs, stateLabel, taskText } from "../lib/dispatchView.ts";

test("stateLabel names the three states", () => {
  assert.deepEqual([stateLabel("off"), stateLabel("free"), stateLabel("busy")], ["Nghỉ", "Rảnh", "Bận"]);
});

test("remainingMs counts on the server's clock and never goes below zero", () => {
  const expires = "2026-12-16T10:05:00.000Z";
  const server = "2026-12-16T10:00:00.000Z";
  assert.equal(remainingMs(expires, server, 0), 300_000);
  assert.equal(remainingMs(expires, server, 60_000), 240_000);
  assert.equal(remainingMs(expires, server, 400_000), 0);
});

test("a phone whose clock is 7 minutes off still shows the right time left", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-16T10:07:00.000Z") });
  assert.equal(remainingMs("2026-12-16T10:02:00.000Z", "2026-12-16T10:00:00.000Z", 30_000), 90_000);
});

test("clock shows minutes and two-digit seconds, rounding up so 0:00 means over", () => {
  assert.deepEqual([clock(107_000), clock(59_001), clock(1), clock(0), clock(300_000)], ["1:47", "1:00", "0:01", "0:00", "5:00"]);
});

test("every log type has its own sentence, and an unknown one a neutral line", () => {
  const say = (type: string, data: Record<string, unknown> = {}) => logText({ type, driverCode: "SP-001", data });
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ["offer_sent", { count: 3 }, /^Đã gửi đơn 3 kiện cho SP-001$/],
    ["offer_accepted", { count: 3 }, /^SP-001 đã nhận đơn 3 kiện$/],
    ["offer_declined", {}, /^SP-001 đã từ chối đơn$/],
    ["offer_expired", {}, /^SP-001 không trả lời, đơn chuyển cho người khác$/],
    ["dispatch_waiting", { count: 2 }, /^Chưa có ai nhận đơn 2 kiện, đang chờ người rảnh$/],
    ["dispatch_cancelled", {}, /^Lượt giao việc đã huỷ$/],
    ["parcel_released", {}, /^Kiện hàng đã được lấy lại khỏi SP-001$/],
    ["handed_over", { count: 5 }, /^Đã bàn giao 5 kiện cho SP-001$/],
    ["handed_over", { orderId: "abcdef1234567890" }, /^Đã bàn giao đơn #34567890 cho SP-001$/],
    ["arrived", { orderId: "abcdef1234567890", reported: true }, /^SP-001 báo đã tới kho với đơn #34567890$/],
    ["arrived", { orderId: "abcdef1234567890" }, /^Đơn #34567890 đã tới kho$/],
    ["arrived", { count: 12, reported: true }, /^SP-001 báo đã tới kho với 12 kiện$/],
    ["arrived", { count: 12 }, /^12 kiện đã tới kho$/],
    ["delivered", { orderId: "abcdef1234567890" }, /^Đơn #34567890 đã giao thành công$/],
    ["failed", { orderId: "abcdef1234567890" }, /^Đơn #34567890 giao không thành công$/],
    ["duty_on", {}, /^SP-001 bắt đầu nhận việc$/],
    ["duty_off", {}, /^SP-001 nghỉ nhận việc$/],
    ["profile_changed", { changes: { plate: { from: null, to: "59X1" }, code: { from: "SP-001", to: "NV7" } } }, /^SP-001 đổi biển số: trống → 59X1, mã số: SP-001 → NV7$/],
    ["driver_assigned", {}, /^SP-001 được gán vào kho$/],
    ["driver_removed", { code: "SP-009" }, /^SP-009 đã rời kho$/],
    ["request_created", { type: "capacity", from: "30", to: "50" }, /^SP-001 xin đổi sức chở: 30 → 50$/],
    ["request_approved", { type: "kind", from: "shipper", to: "truck" }, /^Admin duyệt cho SP-001 đổi loại người chở: shipper → xe hàng$/],
    ["request_rejected", { type: "kind", from: "shipper", to: "truck" }, /^Admin từ chối yêu cầu của SP-001 đổi loại người chở: shipper → xe hàng$/],
    ["transport_noted", { orderId: "abcdef1234567890", company: "VNA", ref: "VN1" }, /^Đơn #34567890 đi VNA VN1$/],
  ];
  for (const [type, data, want] of cases) assert.match(say(type, data), want, type);
  assert.equal(say("something_new"), "Có cập nhật mới");
});

test("a flight leaving without a driver, or a driver who is gone, still reads well", () => {
  assert.equal(logText({ type: "handed_over", driverCode: null, data: { orderId: "abcdef1234" } }), "Đơn #cdef1234 đã rời kho");
  assert.equal(logText({ type: "handed_over", driverCode: null, data: { count: 12 } }), "12 kiện đã rời kho");
  assert.equal(logText({ type: "offer_declined", driverCode: null, data: {} }), "Người chở đã từ chối đơn");
});

test("parcels go together only when all can be dispatched and share the next stop", () => {
  const p = (to: string, dispatchable = true) => ({ dispatchable, nextLeg: { from: "A", to } });
  assert.equal(canDispatchTogether([p("B"), p("B")]), true);
  assert.equal(canDispatchTogether([p("B"), p("C")]), false);
  assert.equal(canDispatchTogether([p("B"), p("B", false)]), false);
  assert.equal(canDispatchTogether([]), false);
  assert.equal(canDispatchTogether([{ dispatchable: true, nextLeg: null }]), false);
});

test("chunk splits long handovers", () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 2), []);
});

test("a parcel offers dispatch, handover or a plain scan, never two ways to leave", () => {
  const p = (over: object) => ({ nextActions: ["departed_hub"], nextLeg: { from: "A", to: "B", mode: "road" }, carrier: null, dispatch: null, dispatchable: false, ...over });
  assert.deepEqual(parcelActions(p({ dispatchable: true })), { dispatch: true, handOver: false, scans: [] });
  assert.deepEqual(parcelActions(p({ carrier: { userId: "a" }, dispatch: { status: "accepted" } })), { dispatch: false, handOver: true, scans: [] });
  assert.deepEqual(parcelActions(p({ dispatch: { status: "offering" } })), { dispatch: false, handOver: false, scans: [] });
  assert.deepEqual(parcelActions(p({ nextLeg: { from: "A", to: "B", mode: "air" } })), { dispatch: false, handOver: false, scans: ["departed_hub"] });
  assert.deepEqual(parcelActions(p({ nextActions: ["arrived_hub"], carrier: { userId: "a" } })), { dispatch: false, handOver: false, scans: ["arrived_hub"] });
  assert.deepEqual(parcelActions(p({ nextActions: ["delivered", "failed_attempt"], nextLeg: null })).scans, ["delivered", "failed_attempt"]);
  assert.deepEqual(parcelActions(p({ nextActions: [], carrier: { userId: "a" }, dispatch: { status: "accepted" } })), { dispatch: false, handOver: false, scans: [] });
});

test("taskText sums up what a driver is doing", () => {
  const t = (to: string, count: number, handedOver = true) => ({ from: "Kho A", to, count, handedOver });
  assert.equal(taskText([]), "");
  assert.equal(taskText([t("Kho B", 12)]), "12 kiện: Kho A → Kho B");
  assert.equal(taskText([t("Kho B", 2, false), t("Người nhận", 1)]), "2 kiện: Kho A → Kho B (chờ bàn giao) · 1 kiện: Kho A → Người nhận");
});

test("parcels to collect are grouped per shop, parcels between hubs per route", () => {
  const p = (orderId: string, from: string, to: string, address: string | null) => ({ orderId, from, to, address });
  const groups = groupParcels([
    p("1", "Người bán", "Kho A", "Shop 1"),
    p("2", "Người bán", "Kho A", "Shop 2"),
    p("3", "Người bán", "Kho A", "Shop 1"),
    p("4", "Kho A", "Kho B", null),
    p("5", "Kho A", "Kho B", null),
  ]);
  assert.deepEqual(groups.map((g) => [g.address, g.parcels.map((x) => x.orderId)]), [
    ["Shop 1", ["1", "3"]],
    ["Shop 2", ["2"]],
    [null, ["4", "5"]],
  ]);
});

test("only what the admin edited is sent, so a stale form cannot undo an approval", () => {
  const was = { kind: "shipper", capacity: 30 };
  assert.deepEqual(changedFields(was, { ...was }), {});
  assert.deepEqual(changedFields(was, { kind: "shipper", capacity: 50 }), { capacity: 50 });
  assert.deepEqual(changedFields(was, { kind: "truck", capacity: 300 }), { kind: "truck", capacity: 300 });
});
