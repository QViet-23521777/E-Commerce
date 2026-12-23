import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createTranslator,
  parseAcceptLanguage,
  type CatalogEntry,
} from "../i18n/translate";
import { CATALOG } from "../i18n/catalog";

test("parseAcceptLanguage picks en only for en and en-*", () => {
  for (const h of ["en", "EN-us", "en-US,en;q=0.9", " en ;q=1"]) {
    assert.equal(parseAcceptLanguage(h), "en", h);
  }
  for (const h of ["vi-VN", "*", "fr", "", undefined, null, "eng"]) {
    assert.equal(parseAcceptLanguage(h), "vi", String(h));
  }
});

const small: CatalogEntry[] = [
  { key: "cart.loadFailed", vi: "Lỗi khi lấy giỏ hàng", en: "Failed to load cart", also: ["Không lấy được giỏ hàng"] },
  { key: "stock.left", vi: "Chỉ còn {n} sản phẩm", en: "Only {n} left" },
  { key: "odd.chars", vi: "a.b (c)?", en: "A.B (C)?" },
];
const t = createTranslator(small);

test("exact lookups work in both directions", () => {
  assert.deepEqual(t("Lỗi khi lấy giỏ hàng", "en"), { text: "Failed to load cart", key: "cart.loadFailed" });
  assert.deepEqual(t("Failed to load cart", "vi"), { text: "Lỗi khi lấy giỏ hàng", key: "cart.loadFailed" });
  assert.deepEqual(t("Lỗi khi lấy giỏ hàng", "vi"), { text: "Lỗi khi lấy giỏ hàng", key: "cart.loadFailed" });
});

test("also variants translate", () => {
  assert.equal(t("Không lấy được giỏ hàng", "en").text, "Failed to load cart");
});

test("placeholder patterns fill captured values", () => {
  assert.equal(t("Chỉ còn 3 sản phẩm", "en").text, "Only 3 left");
  assert.equal(t("Only 12 left", "vi").text, "Chỉ còn 12 sản phẩm");
});

test("unknown text passes through without key", () => {
  assert.deepEqual(t("xyz", "en"), { text: "xyz" });
});

test("regex characters are matched literally", () => {
  assert.equal(t("a.b (c)?", "en").text, "A.B (C)?");
  assert.deepEqual(t("aXb (c)", "en"), { text: "aXb (c)" });
});

const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test("real CATALOG is consistent", () => {
  const keys = new Set<string>();
  const owner = new Map<string, string>();
  for (const e of CATALOG) {
    assert.ok(!keys.has(e.key), `duplicate key ${e.key}`);
    keys.add(e.key);
    assert.ok(e.key && e.vi && e.en, `empty field in ${e.key}`);
    assert.deepEqual(params(e.vi), params(e.en), `params differ in ${e.key}`);
    for (const s of [e.vi, e.en, ...(e.also ?? [])]) {
      assert.ok(s.length > 0, `empty string in ${e.key}`);
      const prev = owner.get(s);
      assert.ok(!prev || prev === e.key, `"${s}" in ${prev} and ${e.key}`);
      owner.set(s, e.key);
    }
  }
});

test("real CATALOG translates known gateway messages", () => {
  const tr = createTranslator(CATALOG);
  assert.equal(tr("Authentication failed", "vi").text, "Xác thực không thành công");
  assert.equal(tr("Xác thực không thành công", "en").text, "Authentication failed");
});

test("INVALID_SECRET code becomes a sentence with its key", () => {
  const tr = createTranslator(CATALOG);
  assert.deepEqual(tr("INVALID_SECRET", "en"), {
    text: "The secret code is incorrect.",
    key: "gateway.invalidSecret",
  });
});

test("a placeholder repeated inside one pattern must match the same text", () => {
  const entries: CatalogEntry[] = [{ key: "t.dup", vi: "{a} và {a}", en: "{a} and {a}" }];
  const tr = createTranslator(entries);
  assert.deepEqual(tr("x và x", "en"), { text: "x and x", key: "t.dup" });
  assert.deepEqual(tr("x và y", "en"), { text: "x và y" });
});

test("tracking and mail sentences translate through the real catalog", () => {
  const full = createTranslator(CATALOG);
  assert.equal(full("Không tìm thấy lượt giao việc", "en").key, "tracking.dispatchNotFound");
  assert.equal(full("Không tìm thấy đơn hàng", "en").key, "common.orderNotFound");
  assert.match(full("Đơn 1a2b3c không chờ giao ở kho của bạn", "en").text, /1a2b3c/);
  assert.match(full("Hãy chọn từ 1 đến 50 kiện", "en").text, /50/);
  assert.ok(full("Kho chưa có người chở, hãy nhờ admin thêm", "en").key);
  const code = full("Mã số cần từ 1 đến 20 ký tự", "en");
  assert.ok(code.key);
  assert.match(code.text, /20/);
  assert.equal(full("Name is required", "vi").text, "Vui lòng nhập tên");
  assert.equal(full("Verification email sent successfully", "vi").text, "Đã gửi email xác minh");
});
