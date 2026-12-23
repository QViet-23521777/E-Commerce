import { test } from "node:test";
import assert from "node:assert/strict";
import { extractMessages, filterByPrefix, findMissing } from "../i18n/missing";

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

test("extractMessages skips sentences on a line marked // i18n-ignore", () => {
  const source = [
    'throw new Error("Internal only"); // i18n-ignore: never reaches a user',
    'throw new Error("Shown");',
  ].join("\n");
  assert.deepEqual(extractMessages(source), ["Shown"]);
});

test("filterByPrefix keeps rows under any given path prefix", () => {
  const rows = [
    { path: "services/cartServices/src/a.ts", text: "A" },
    { path: "services/userServices/src/b.ts", text: "B" },
    { path: "gateway/src/c.ts", text: "C" },
  ];
  assert.deepEqual(filterByPrefix(rows, ["services/cartServices"]).map((r) => r.text), ["A"]);
  assert.deepEqual(filterByPrefix(rows, ["gateway", "services/user"]).map((r) => r.text), ["B", "C"]);
  assert.equal(filterByPrefix(rows, []).length, 3);
});

test("extractMessages picks literals passed to err(status, ...) and fail(c, status, ...)", () => {
  const source = [
    'return err(404, "Call not found");',
    'return fail(c, 401, "Bạn cần đăng nhập");',
    'return err(409, ENDED);',
    'return err(400, `Plain ${x}`);',
  ].join("\n");
  assert.deepEqual(extractMessages(source), ["Call not found", "Bạn cần đăng nhập"]);
});
