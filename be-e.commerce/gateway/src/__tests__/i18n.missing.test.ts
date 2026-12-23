import { test } from "node:test";
import assert from "node:assert/strict";
import { createTranslator } from "../i18n/translate";
import { extractMessages, filterByPrefix, findMissing } from "../i18n/missing";

test("extractMessages picks literals after message:, new Error( and new XError(", () => {
  const source =
    'return c.json({ success: false, message: "Lỗi khi lấy giỏ hàng" }, 500); throw new ValidationError("Invalid cart item"); throw new Error(\'Bad\'); x({ message: error.message }); y({ message: `Hi ${n}` })';
  assert.deepEqual(extractMessages(source), [
    "Lỗi khi lấy giỏ hàng",
    "Invalid cart item",
    "Bad",
    "Hi {n}",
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
  assert.deepEqual(extractMessages(source), ["Call not found", "Bạn cần đăng nhập", "Plain {x}"]);
});

test("extractMessages picks ScanError, pass() and uppercase constants", () => {
  const source = [
    'throw new ScanError(400, "Thiếu mã kho");',
    'const NOT_FOUND = "Không tìm thấy yêu cầu";',
    'const local = "không phải hằng";',
  ].join("\n");
  assert.deepEqual(extractMessages(source), ["Thiếu mã kho", "Không tìm thấy yêu cầu"]);
});

test("extractMessages normalises template placeholders to the name after the last dot", () => {
  const source = [
    "throw new ScanError(400, `Hãy chọn từ 1 đến ${MAX_PARCELS} kiện`);",
    "throw new ScanError(400, `Đơn ${p.orderId} không chờ giao ở kho của bạn`);",
    "throw new ScanError(400, `Còn ${held.length} kiện`);",
  ].join("\n");
  assert.deepEqual(extractMessages(source), [
    "Hãy chọn từ 1 đến {MAX_PARCELS} kiện",
    "Đơn {orderId} không chờ giao ở kho của bạn",
    "Còn {length} kiện",
  ]);
});

test("extractMessages reads every literal of a multi-line ?: inside an Error call", () => {
  const source = 'throw new ScanError(\n  409,\n  cond\n    ? "Câu A"\n    : "Câu B",\n);\nx("Ngoài");';
  assert.deepEqual(extractMessages(source), ["Câu A", "Câu B"]);
});

test("extractMessages skips console logs, comment lines and i18n-ignore", () => {
  const source = [
    "console.error(`[tracking] lỗi ${x}`);",
    '// throw new Error("in a comment");',
    ' * message: "in a doc comment"',
    'throw new ScanError(400, "Thật"); // i18n-ignore: data',
  ].join("\n");
  assert.deepEqual(extractMessages(source), []);
});

test("extractMessages picks the literal passed to pass(...)", () => {
  assert.deepEqual(extractMessages('return pass("Bạn không chở được chặng này");'), [
    "Bạn không chở được chặng này",
  ]);
});

test("uppercase constants count only when the value has a space", () => {
  const source = [
    'const NOT_FOUND = "Không tìm thấy yêu cầu";',
    'const PROVIDER = "VNPAY";',
    'const TYPE: string = "string";',
    'const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";',
  ].join("\n");
  assert.deepEqual(extractMessages(source), ["Không tìm thấy yêu cầu"]);
});

test("a normalised template counts as present when the catalog has the matching {x} entry", () => {
  const translate = createTranslator([
    { key: "t.pick", vi: "Hãy chọn từ 1 đến {max} kiện", en: "Choose 1 to {max} parcels" },
  ]);
  const has = (t: string) => translate(t, "en").key !== undefined;
  const src = 'throw new ScanError(400, `Hãy chọn từ 1 đến ${MAX_PARCELS} kiện`);';
  assert.deepEqual(findMissing([{ path: "a.ts", source: src }], has), []);
});
