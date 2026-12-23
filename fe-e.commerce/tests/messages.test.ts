import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function load(lang: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(`../messages/${lang}.json`, import.meta.url), "utf8"));
}

function flatten(obj: Record<string, unknown>, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object") {
      for (const [ck, cv] of flatten(v as Record<string, unknown>, key)) out.set(ck, cv);
    } else {
      out.set(key, String(v));
    }
  }
  return out;
}

function params(s: string): string[] {
  return [...new Set([...s.matchAll(/\{\s*(\w+)/g)].map((m) => m[1]))].sort();
}

const vi = flatten(load("vi"));
const en = flatten(load("en"));

test("vi and en have the same keys", () => {
  const missingInEn = [...vi.keys()].filter((k) => !en.has(k));
  const missingInVi = [...en.keys()].filter((k) => !vi.has(k));
  assert.deepEqual(missingInEn, [], `missing in en: ${missingInEn.join(", ")}`);
  assert.deepEqual(missingInVi, [], `missing in vi: ${missingInVi.join(", ")}`);
});

test("no empty strings", () => {
  for (const [name, map] of [["vi", vi], ["en", en]] as const) {
    for (const [k, v] of map) assert.notEqual(v.trim(), "", `${name}.${k} is empty`);
  }
});

test("placeholder names match between vi and en", () => {
  for (const [k, v] of vi) {
    const other = en.get(k);
    if (other === undefined) continue;
    assert.deepEqual(params(v), params(other), `params differ for ${k}`);
  }
});

test("en.json has no Vietnamese diacritics", () => {
  const diacritics = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/iu;
  const bad = [...en].filter(([, v]) => diacritics.test(v)).map(([k]) => k);
  assert.deepEqual(bad, [], `Vietnamese text in en: ${bad.join(", ")}`);
});

test("has languageSwitcher.label", () => {
  assert.ok(vi.has("languageSwitcher.label"));
  assert.ok(en.has("languageSwitcher.label"));
});

// The product page passes { count }; a renamed placeholder breaks the Reviews tab label.
test("product.tabs.reviewsWithCount keeps the {count} placeholder the page passes", () => {
  for (const lang of ["vi", "en"]) {
    assert.match(flatten(load(lang)).get("product.tabs.reviewsWithCount") ?? "", /\{count\}/, lang);
  }
});
