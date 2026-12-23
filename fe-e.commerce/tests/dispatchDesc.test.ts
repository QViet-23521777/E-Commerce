import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTranslator } from "use-intl/core";
import { failureGroups, logDesc, logText, stateLabelKey, taskDescs } from "../lib/dispatchView.ts";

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

// The vi messages must read exactly like the sentences logText gives today.
test("vi messages render logDesc to the same sentence as logText", () => {
  const messages = JSON.parse(readFileSync(new URL("../messages/vi.json", import.meta.url), "utf8"));
  const t = createTranslator({ locale: "vi", messages });
  const show = (v: unknown) => (v === null || v === undefined || v === "" ? t("dispatch.log.empty") : v === "truck" ? t("dispatch.kind.truck") : String(v));
  const render = (e: { type: string; driverCode: string | null; data: Record<string, unknown> }) => {
    const desc = logDesc(e);
    const values: Record<string, string | number> = { ...desc.values };
    if ("who" in values && values.who === "") values.who = t("dispatch.log.someone");
    if ("code" in values && values.code === "") values.code = t("dispatch.log.someone");
    if (desc.changes) {
      const text = desc.changes
        .map((c) => `${t(`dispatch.field.${c.field}` as never)}: ${show(c.from)} → ${show(c.to)}`)
        .join(", ");
      values.changes = text;
      values.change = text;
    }
    return t(desc.key as never, values as never);
  };
  const events: [string, string | null, Record<string, unknown>][] = [
    ["offer_sent", "SP-001", { count: 3 }],
    ["offer_sent", "SP-001", {}],
    ["offer_sent", null, { count: 3 }],
    ["offer_accepted", "SP-001", { count: 3 }],
    ["offer_accepted", "SP-001", {}],
    ["offer_declined", "SP-001", {}],
    ["offer_declined", null, {}],
    ["offer_expired", "SP-001", {}],
    ["dispatch_waiting", "SP-001", { count: 2 }],
    ["dispatch_waiting", "SP-001", {}],
    ["dispatch_cancelled", "SP-001", {}],
    ["parcel_released", "SP-001", {}],
    ["handed_over", "SP-001", { count: 5 }],
    ["handed_over", "SP-001", { orderId: O }],
    ["handed_over", null, { orderId: "abcdef1234" }],
    ["handed_over", null, { count: 12 }],
    ["arrived", "SP-001", { orderId: O, reported: true }],
    ["arrived", "SP-001", { orderId: O }],
    ["arrived", "SP-001", { count: 12, reported: true }],
    ["arrived", "SP-001", { count: 12 }],
    ["delivered", "SP-001", { orderId: O }],
    ["failed", "SP-001", { orderId: O }],
    ["duty_on", "SP-001", {}],
    ["duty_off", "SP-001", {}],
    ["profile_changed", "SP-001", { changes: { plate: { from: null, to: "59X1" }, code: { from: "SP-001", to: "NV7" } } }],
    ["driver_assigned", "SP-001", {}],
    ["driver_removed", "SP-001", { code: "SP-009" }],
    ["request_created", "SP-001", { type: "capacity", from: "30", to: "50" }],
    ["request_approved", "SP-001", { type: "kind", from: "shipper", to: "truck" }],
    ["request_rejected", "SP-001", { type: "kind", from: "shipper", to: "truck" }],
    ["transport_noted", "SP-001", { orderId: O, company: "VNA", ref: "VN1" }],
    ["something_new", "SP-001", {}],
  ];
  for (const [type, driverCode, data] of events) {
    const e = { type, driverCode, data };
    assert.equal(render(e), logText(e), `${type} ${JSON.stringify(data)}`);
  }
});

test("vi task lines read like taskText", () => {
  const messages = JSON.parse(readFileSync(new URL("../messages/vi.json", import.meta.url), "utf8"));
  const t = createTranslator({ locale: "vi", messages });
  const [a, b] = taskDescs([
    { from: "Kho A", to: "Kho B", count: 2, handedOver: true },
    { from: "Kho A", to: "Kho C", count: 1, handedOver: false },
  ]);
  assert.equal(t(a.key as never, a.values as never), "2 kiện: Kho A → Kho B");
  assert.equal(t(b.key as never, b.values as never), "1 kiện: Kho A → Kho C (chờ bàn giao)");
});
