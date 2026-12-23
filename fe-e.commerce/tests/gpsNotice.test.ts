import { test } from "node:test";
import assert from "node:assert/strict";
import { gpsNotice } from "../lib/gpsNotice.ts";

test("409 stops sending", () => {
  assert.deepEqual(gpsNotice(409), {
    text: "Đơn này không còn ở trạng thái đang giao, đã dừng gửi vị trí.",
    stop: true,
  });
});
test("403 stops sending", () => {
  assert.deepEqual(gpsNotice(403), {
    text: "Bạn không còn được giao đơn này, đã dừng gửi vị trí.",
    stop: true,
  });
});
test("503 keeps retrying", () => {
  assert.deepEqual(gpsNotice(503), {
    text: "Máy chủ định vị đang lỗi, vẫn đang thử gửi lại.",
    stop: false,
  });
});
test("422 invalid position", () => {
  assert.deepEqual(gpsNotice(422), { text: "Vị trí không hợp lệ", stop: false });
});
test("other statuses give null", () => {
  assert.equal(gpsNotice(500), null);
  assert.equal(gpsNotice(undefined), null);
});

import { nextNotice } from "../lib/gpsNotice.ts";

const base = { orderId: "o1", activeOrderId: "o1" };
test("nextNotice: result for a non-active order changes nothing", () => {
  assert.equal(nextNotice("x", { ...base, orderId: "old", status: 409, ok: false }), "x");
  assert.equal(nextNotice("x", { ...base, orderId: "old", ok: true }), "x");
  assert.equal(nextNotice(null, { ...base, activeOrderId: null, status: 409, ok: false }), null);
});
test("nextNotice: success clears the notice", () => {
  assert.equal(nextNotice("x", { ...base, ok: true }), null);
});
test("nextNotice: known status shows its text", () => {
  assert.equal(nextNotice(null, { ...base, status: 503, ok: false }), "Máy chủ định vị đang lỗi, vẫn đang thử gửi lại.");
  assert.equal(nextNotice("x", { ...base, status: 409, ok: false }), gpsNotice(409)!.text);
});
test("nextNotice: unknown failure shows the retry text", () => {
  const t = "Không gửi được vị trí, đang thử lại.";
  assert.equal(nextNotice(null, { ...base, status: 500, ok: false }), t);
  assert.equal(nextNotice(null, { ...base, ok: false }), t);
});

import { GPS_RETRY_KEY, gpsNoticeKey, nextNoticeKey } from "../lib/gpsNotice.ts";

test("gpsNoticeKey keeps the status codes and stop flags", () => {
  assert.deepEqual(gpsNoticeKey(409), { key: "dispatch.gps.notDelivering", stop: true });
  assert.deepEqual(gpsNoticeKey(403), { key: "dispatch.gps.notAssigned", stop: true });
  assert.deepEqual(gpsNoticeKey(503), { key: "dispatch.gps.serverDown", stop: false });
  assert.deepEqual(gpsNoticeKey(422), { key: "dispatch.gps.invalid", stop: false });
  assert.equal(gpsNoticeKey(500), null);
  assert.equal(gpsNoticeKey(undefined), null);
});
test("nextNoticeKey follows nextNotice but returns keys", () => {
  assert.equal(nextNoticeKey("x", { ...base, orderId: "old", status: 409, ok: false }), "x");
  assert.equal(nextNoticeKey(null, { ...base, activeOrderId: null, status: 409, ok: false }), null);
  assert.equal(nextNoticeKey("x", { ...base, ok: true }), null);
  assert.equal(nextNoticeKey(null, { ...base, status: 503, ok: false }), "dispatch.gps.serverDown");
  assert.equal(nextNoticeKey("x", { ...base, status: 409, ok: false }), "dispatch.gps.notDelivering");
  assert.equal(nextNoticeKey(null, { ...base, status: 500, ok: false }), GPS_RETRY_KEY);
  assert.equal(nextNoticeKey(null, { ...base, ok: false }), "dispatch.gps.retry");
});
