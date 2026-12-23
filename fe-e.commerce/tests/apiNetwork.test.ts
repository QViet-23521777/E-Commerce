import { test } from "node:test";
import assert from "node:assert/strict";
import { toNetworkError } from "../lib/apiError.ts";

test("toNetworkError speaks Vietnamese", () => {
  assert.deepEqual(toNetworkError("vi"), {
    status: 0,
    code: "NETWORK_ERROR",
    message: "Không kết nối được máy chủ, vui lòng thử lại",
  });
});

test("toNetworkError speaks English", () => {
  assert.equal(toNetworkError("en").message, "Can't reach the server, please try again");
});
