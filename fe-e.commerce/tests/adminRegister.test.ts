import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ADMIN_REGISTER_CODES, adminRegisterErrorKey } from "../lib/adminRegister.ts";

function load(lang: string): { admin: { register: { errors: Record<string, string> } } } {
  return JSON.parse(readFileSync(new URL(`../messages/${lang}.json`, import.meta.url), "utf8"));
}

test("the four route codes map to their keys", () => {
  assert.equal(adminRegisterErrorKey("SERVER_MISCONFIGURED"), "misconfigured");
  assert.equal(adminRegisterErrorKey("INVALID_SECRET"), "invalidSecret");
  assert.equal(adminRegisterErrorKey("GATEWAY_UNREACHABLE"), "gatewayUnreachable");
  assert.equal(adminRegisterErrorKey("MISSING_FIELDS"), "missingFields");
});

test("other codes give null", () => {
  for (const c of [undefined, "", "Email already exists"]) assert.equal(adminRegisterErrorKey(c), null);
});

test("every key exists in vi and en", () => {
  for (const lang of ["vi", "en"]) {
    const errors = load(lang).admin.register?.errors ?? {};
    for (const key of Object.keys(ADMIN_REGISTER_CODES)) {
      assert.ok(typeof errors[key] === "string" && errors[key], `${lang} admin.register.errors.${key}`);
    }
  }
});
