import { test } from "node:test";
import assert from "node:assert/strict";
import { isCredentialRequest } from "../lib/authPaths.ts";

test("sign-in and OTP calls are credential requests: a 401 there means wrong input, not an expired session", () => {
  for (const p of [
    "/api/users/login",
    "/api/users/second-factor-auth",
    "/api/admin/login",
    "/api/admin/second-factor-auth",
    "/api/users/register",
    "/api/users/login?x=1",
  ]) {
    assert.equal(isCredentialRequest(p), true, p);
  }
});

test("ordinary API calls are not credential requests", () => {
  for (const p of ["/api/users/profile", "/api/payments/seller", "/api/users/loginx", "/api/admin/users"]) {
    assert.equal(isCredentialRequest(p), false, p);
  }
});
