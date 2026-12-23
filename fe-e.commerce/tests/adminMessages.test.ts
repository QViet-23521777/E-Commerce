import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const load = (lang: string) =>
  JSON.parse(readFileSync(new URL(`../messages/${lang}.json`, import.meta.url), "utf8")).admin;

function flatten(node: unknown, prefix = "admin", out: Record<string, string> = {}): Record<string, string> {
  if (typeof node === "string") out[prefix] = node;
  else if (node && typeof node === "object")
    for (const [k, v] of Object.entries(node)) flatten(v, `${prefix}.${k}`, out);
  return out;
}

const vi = flatten(load("vi"));
const en = flatten(load("en"));

test("every English admin message with a {count} uses plural", () => {
  const bad = Object.entries(en).filter(([, v]) => v.includes("{count") && !v.includes("plural,"));
  assert.deepEqual(bad.map(([k]) => k), []);
});

test("admin keys match in vi and en", () => {
  const v = Object.keys(vi);
  const e = Object.keys(en);
  assert.deepEqual(v.filter((k) => !(k in en)), [], "in vi, missing in en");
  assert.deepEqual(e.filter((k) => !(k in vi)), [], "in en, missing in vi");
});
