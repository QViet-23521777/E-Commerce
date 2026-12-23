import { test } from "node:test";
import assert from "node:assert/strict";
import { translateOr, type KeyTranslator } from "../lib/i18nKeys.ts";

const messages: Record<string, string> = { "tag.sale": "Giảm giá", "tag.hot": "Bán chạy" };
const t = Object.assign((key: string) => messages[key] ?? `missing:${key}`, {
  has: (key: string) => Object.hasOwn(messages, key),
}) as KeyTranslator<string>;

test("translateOr returns the translation of a known key", () => {
  assert.equal(translateOr(t, "tag.sale", "Sale"), "Giảm giá");
});

test("translateOr returns the fallback for an unknown key", () => {
  assert.equal(translateOr(t, "tag.new", "New"), "New");
  assert.equal(translateOr(t, "tag.constructor", "constructor"), "constructor");
});
