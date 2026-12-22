import { test } from "node:test";
import assert from "node:assert/strict";
import { CATALOG } from "../i18n/catalog";
import { createTranslator } from "../i18n/translate";

const vars = (s: string) => [...new Set([...s.matchAll(/\{([A-Za-z_$][\w$]*)\}/g)].map((m) => m[1]))].sort();

const LEGACY_KEYS = [
  "auth.failed", "auth.headerMissing", "auth.staffNotAllowed", "auth.wrongPortal",
  "auth.adminRequired", "auth.notYourAccount", "auth.noPermission", "request.invalidJson",
  "rateLimit.tooMany", "upstream.unavailable", "upstream.timeout", "request.invalidPath",
  "payment.invalidSignature", "common.notFound", "product.notFound", "ip.notConfigured",
  "ip.notAllowed",
];

test("catalog keys are unique", () => {
  const keys = CATALOG.map((e) => e.key);
  assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), []);
});

test("no source sentence belongs to two entries", () => {
  const seen = new Map<string, string>();
  const clashes: string[] = [];
  for (const e of CATALOG) {
    for (const s of new Set([e.vi, e.en, ...(e.also ?? [])])) {
      const owner = seen.get(s);
      if (owner !== undefined && owner !== e.key) clashes.push(`${s} (${owner}, ${e.key})`);
      seen.set(s, e.key);
    }
  }
  assert.deepEqual(clashes, []);
});

test("vi and en use the same placeholders and are non-empty", () => {
  for (const e of CATALOG) {
    assert.ok(e.vi.trim() && e.en.trim(), `${e.key} empty`);
    assert.deepEqual(vars(e.vi), vars(e.en), e.key);
  }
});

test("en text has no Vietnamese diacritics", () => {
  const viChars = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;
  for (const e of CATALOG) assert.ok(!viChars.test(e.en), e.key);
});

test("translator builds from the catalog and keeps the original keys", () => {
  assert.doesNotThrow(() => createTranslator(CATALOG));
  const keys = new Set(CATALOG.map((e) => e.key));
  for (const k of LEGACY_KEYS) assert.ok(keys.has(k), k);
});
