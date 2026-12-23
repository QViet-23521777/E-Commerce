import { test } from "node:test";
import assert from "node:assert/strict";
import { GPS_RETRY_KEY, gpsNoticeKey, nextNoticeKey } from "../lib/gpsNotice.ts";
const base = { orderId: "o1", activeOrderId: "o1" };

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
