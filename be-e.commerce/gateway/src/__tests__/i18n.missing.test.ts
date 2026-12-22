import { test } from "node:test";
import assert from "node:assert/strict";
import { extractMessages, findMissing } from "../i18n/missing";

test("extractMessages picks literals after message:, new Error( and new XError(", () => {
  const source =
    'return c.json({ success: false, message: "Lỗi khi lấy giỏ hàng" }, 500); throw new ValidationError("Invalid cart item"); throw new Error(\'Bad\'); x({ message: error.message }); y({ message: `Hi ${n}` })';
  assert.deepEqual(extractMessages(source), [
    "Lỗi khi lấy giỏ hàng",
    "Invalid cart item",
    "Bad",
  ]);
});

test("findMissing returns only texts the catalog does not know", () => {
  assert.deepEqual(
    findMissing([{ path: "a.ts", source: 'message: "A", message: "B"' }], (t) => t === "A"),
    [{ path: "a.ts", text: "B" }],
  );
});
