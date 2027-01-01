import { test } from "node:test";
import assert from "node:assert/strict";
import { driverNameView, failureGroups, logDesc, logLineText, stateLabelKey, taskDescs } from "../lib/dispatchView.ts";

const O = "abcdef1234567890"; // short form "#34567890"

test("logDesc: every log type gives its own key and values", () => {
  const d = (type: string, data: Record<string, unknown> = {}, driverCode: string | null = "SP-001") =>
    logDesc({ type, driverCode, data });
  const cases: [string, Record<string, unknown>, string, Record<string, string | number>?][] = [
    ["offer_sent", { count: 3 }, "offerSent", { who: "SP-001", count: 3 }],
    ["offer_sent", {}, "offerSentNoCount", { who: "SP-001" }],
    ["offer_accepted", { count: 3 }, "offerAccepted", { who: "SP-001", count: 3 }],
    ["offer_accepted", {}, "offerAcceptedNoCount", { who: "SP-001" }],
    ["offer_declined", {}, "offerDeclined", { who: "SP-001" }],
    ["offer_declined", { reason: "many", value: 3 }, "offerDeclinedWhy.many", { who: "SP-001", count: 3 }],
    ["offer_declined", { reason: "direction", area: "N" }, "offerDeclinedWhy.N", { who: "SP-001" }],
    ["offer_declined", { reason: "mystery" }, "offerDeclined", { who: "SP-001" }],
    ["offer_expired", {}, "offerExpired", { who: "SP-001" }],
    ["dispatch_waiting", { count: 2 }, "waiting", { count: 2 }],
    ["dispatch_waiting", {}, "waitingNoCount"],
    ["dispatch_cancelled", {}, "dispatchCancelled"],
    ["parcel_released", {}, "parcelReleased", { who: "SP-001" }],
    ["handed_over", { count: 5 }, "handedOver.toDriverCount", { who: "SP-001", count: 5 }],
    ["handed_over", { orderId: O }, "handedOver.toDriverOrder", { who: "SP-001", order: "#34567890" }],
    ["arrived", { orderId: O, reported: true }, "arrived.reportedOrder", { who: "SP-001", order: "#34567890" }],
    ["arrived", { orderId: O }, "arrived.order", { order: "#34567890" }],
    ["arrived", { count: 12, reported: true }, "arrived.reportedCount", { who: "SP-001", count: 12 }],
    ["arrived", { count: 12 }, "arrived.count", { count: 12 }],
    ["delivered", { orderId: O }, "delivered", { order: "#34567890" }],
    ["failed", { orderId: O }, "failed", { order: "#34567890" }],
    ["duty_on", {}, "dutyOn", { who: "SP-001" }],
    ["duty_off", {}, "dutyOff", { who: "SP-001" }],
    ["driver_assigned", {}, "driverAssigned", { who: "SP-001" }],
    ["driver_removed", { code: "SP-009" }, "driverRemoved", { code: "SP-009" }],
    ["transport_noted", { orderId: O, company: "VNA", ref: "VN1" }, "transportNoted", { order: "#34567890", company: "VNA", ref: "VN1", transport: "VNA VN1" }],
    ["transport_noted", { orderId: O, ref: "VN1" }, "transportNoted", { order: "#34567890", company: "", ref: "VN1", transport: "VN1" }],
  ];
  for (const [type, data, key, values] of cases) {
    const got = d(type, data);
    assert.equal(got.key, `dispatch.log.${key}`, type);
    assert.deepEqual(got.values, values, `${type} ${key}`);
  }
  assert.equal(d("weird").key, "dispatch.log.unknown");
});

test("logDesc: a flight leaving without a driver", () => {
  const d = (data: Record<string, unknown>) => logDesc({ type: "handed_over", driverCode: null, data });
  assert.deepEqual(d({ orderId: "abcdef1234" }), { key: "dispatch.log.handedOver.leftOrder", values: { order: "#cdef1234" } });
  assert.deepEqual(d({ count: 12 }), { key: "dispatch.log.handedOver.leftCount", values: { count: 12 } });
});

test("logDesc: no driverCode gives an empty who", () => {
  assert.equal(logDesc({ type: "offer_sent", driverCode: null, data: { count: 1 } }).values?.who, "");
  assert.equal(logDesc({ type: "offer_declined", driverCode: null, data: {} }).values?.who, "");
  assert.equal(logDesc({ type: "driver_removed", driverCode: "SP-1", data: {} }).values?.code, "SP-1");
});

test("logDesc: profile_changed and requests carry raw changes", () => {
  const p = logDesc({
    type: "profile_changed",
    driverCode: "SP-001",
    data: { changes: { plate: { from: null, to: "59X1" }, code: { from: "SP-001", to: "NV7" } } },
  });
  assert.equal(p.key, "dispatch.log.profileChanged");
  assert.equal(p.changes?.length, 2);
  assert.deepEqual(p.changes?.[0], { field: "plate", from: null, to: "59X1" });
  const moved = logDesc({ type: "request_created", driverCode: "SP-001", data: { type: "hub", from: "Kho A", to: "Kho B" } });
  assert.deepEqual(moved.changes, [{ field: "hub", from: "Kho A", to: "Kho B" }]);
  const r = logDesc({ type: "request_approved", driverCode: "SP-001", data: { type: "kind", from: "shipper", to: "truck" } });
  assert.equal(r.key, "dispatch.log.requestApproved");
  assert.deepEqual(r.changes, [{ field: "kind", from: "shipper", to: "truck" }]);
  assert.equal(logDesc({ type: "request_created", driverCode: "a", data: { type: "capacity", from: "30", to: "50" } }).key, "dispatch.log.requestCreated");
  assert.equal(logDesc({ type: "request_rejected", driverCode: "a", data: { type: "capacity" } }).key, "dispatch.log.requestRejected");
  assert.equal(logDesc({ type: "request_created", driverCode: "a", data: { type: "???" } }).changes?.[0].field, "profile");
});

test("stateLabelKey, taskDescs and failureGroups", () => {
  assert.equal(stateLabelKey("off"), "dispatch.state.off");
  assert.equal(stateLabelKey("free"), "dispatch.state.free");
  assert.equal(stateLabelKey("busy"), "dispatch.state.busy");
  assert.deepEqual(
    taskDescs([
      { from: "Kho A", to: "Người nhận", count: 2, handedOver: true },
      { from: "Kho A", to: "Kho B", count: 1, handedOver: false },
    ]),
    [
      { key: "dispatch.task.line", values: { count: 2, from: "Kho A", to: "Người nhận" } },
      { key: "dispatch.task.lineWaiting", values: { count: 1, from: "Kho A", to: "Kho B" } },
    ],
  );
  assert.deepEqual(
    failureGroups([{ orderId: "a", message: "X" }, { orderId: "b", message: "X" }, { orderId: "c", message: "Y" }]),
    [{ message: "X", count: 2 }, { message: "Y", count: 1 }],
  );
  assert.deepEqual(failureGroups([{ orderId: "a", message: "" }, { orderId: "b", message: "Y" }, { orderId: "c", message: "" }]), [
    { message: "", count: 2 },
    { message: "Y", count: 1 },
  ]);
  assert.deepEqual(failureGroups([]), []);
});


test("logLineText: an empty who starting the sentence is capitalised", () => {
  const t2 = Object.assign(
    (key: string, values?: Record<string, string | number>) =>
      key === "dispatch.log.someone" ? "a driver" : key === "dispatch.log.offerDeclined" ? `${values?.who} declined` : key,
    { has: () => true },
  );
  assert.equal(logLineText(t2, { type: "offer_declined", driverCode: null, data: {} }), "A driver declined");
  assert.equal(logLineText(t2, { type: "offer_declined", driverCode: "SP-001", data: {} }), "SP-001 declined");
});

test("logLineText: changes join with commas, unknown field shows raw, empty and kind values are keys", () => {
  const t = Object.assign(
    (key: string, values?: Record<string, string | number>) =>
      key === "dispatch.log.profileChanged" ? String(values?.changes) : key.startsWith("dispatch.field.") ? `F(${key})` : key,
    { has: (key: string) => key !== "dispatch.field.foo" },
  );
  const text = logLineText(t, {
    type: "profile_changed",
    driverCode: "SP-001",
    data: { changes: { foo: { from: null, to: "truck" }, plate: { from: "A", to: "shipper" } } },
  });
  const [first, second] = text.split(", ");
  assert.equal(first, "foo: dispatch.log.empty → dispatch.kind.truck");
  assert.equal(second, "F(dispatch.field.plate): A → dispatch.kind.shipper");
});

test("driverNameView: a real name is capitalised, a blank one is unnamed", () => {
  assert.deepEqual(driverNameView("an"), { text: "an", capitalize: true });
  assert.deepEqual(driverNameView(""), { unnamed: true });
  assert.deepEqual(driverNameView("  "), { unnamed: true });
  assert.deepEqual(driverNameView(null), { unnamed: true });
  assert.deepEqual(driverNameView(undefined), { unnamed: true });
});
