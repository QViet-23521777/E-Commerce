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
