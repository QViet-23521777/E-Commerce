import { test } from "node:test";
import assert from "node:assert/strict";
import { CATALOG, localizedError, socketLang } from "../i18n/catalog";

test("socketLang accepts only exact en", () => {
  assert.equal(socketLang("en"), "en");
  for (const v of ["EN", undefined, "x", "vi", null]) assert.equal(socketLang(v), "vi");
});

test("localizedError translates for en and adds a code", () => {
  const r = localizedError({ data: { lang: "en" } }, "Đăng nhập để chat");
  assert.equal(r.message, "Log in to chat");
  assert.equal(r.code, "socket.loginToChat");
});

test("localizedError defaults to vi", () => {
  assert.equal(localizedError({ data: {} }, "Đăng nhập để chat").message, "Đăng nhập để chat");
});

test("unknown messages pass through without a code", () => {
  assert.deepEqual(localizedError({ data: { lang: "en" } }, "Buổi live đã kết thúc"), { message: "Buổi live đã kết thúc" });
});

test("catalog is well formed", () => {
  const keys = new Set<string>();
  const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
  for (const e of CATALOG) {
    assert.ok(!keys.has(e.key), `duplicate key ${e.key}`);
    keys.add(e.key);
    assert.ok(e.vi.trim() && e.en.trim(), `empty text in ${e.key}`);
    assert.equal(params(e.vi), params(e.en), `params differ in ${e.key}`);
    for (const s of [e.vi, e.en, ...(e.also ?? [])]) assert.ok(!s.includes("Buổi live đã kết thúc"));
  }
});
