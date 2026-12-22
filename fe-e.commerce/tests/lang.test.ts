import { test } from "node:test";
import assert from "node:assert/strict";
import { currentLang, intlLocale, langCookie, parseLang, readLangCookie } from "../lib/lang.ts";

test("parseLang keeps vi and en and falls back to vi for anything else", () => {
  assert.equal(parseLang("en"), "en");
  assert.equal(parseLang("vi"), "vi");
  for (const v of ["EN", "fr", "", undefined, null, 42]) {
    assert.equal(parseLang(v), "vi", String(v));
  }
});

test("readLangCookie reads the lang cookie from a document.cookie style string", () => {
  assert.equal(readLangCookie("a=1; lang=en; b=2"), "en");
  assert.equal(readLangCookie("lang=xx"), "vi");
  assert.equal(readLangCookie(""), "vi");
  assert.equal(readLangCookie(undefined), "vi");
  assert.equal(readLangCookie("xlang=en"), "vi");
});

test("langCookie writes the shared cookie attributes", () => {
  assert.equal(langCookie("en"), "lang=en; Path=/; Max-Age=31536000; SameSite=Lax");
});

test("intlLocale maps vi to vi-VN and en to en-US", () => {
  assert.equal(intlLocale("vi"), "vi-VN");
  assert.equal(intlLocale("en"), "en-US");
});

test("currentLang defaults to vi when there is no document (server side)", () => {
  assert.equal(typeof (globalThis as { document?: unknown }).document, "undefined");
  assert.equal(currentLang(), "vi");
});
