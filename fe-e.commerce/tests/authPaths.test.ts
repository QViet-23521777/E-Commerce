import { test } from "node:test";
import assert from "node:assert/strict";
import { endsSession, isCredentialRequest, loginPathAfterReset, refreshPath } from "../lib/authPaths.ts";

test("sign-in and OTP calls are credential requests: a 401 there means wrong input, not an expired session", () => {
  for (const p of [
    "/api/users/login",
    "/api/users/second-factor-auth",
    "/api/admin/login",
    "/api/admin/second-factor-auth",
    "/api/users/register",
    "/api/users/login?x=1",
    "/api/hub/login",
    "/api/shipper/login",
  ]) {
    assert.equal(isCredentialRequest(p), true, p);
  }
});

test("ordinary API calls are not credential requests", () => {
  for (const p of ["/api/users/profile", "/api/payments/seller", "/api/users/loginx", "/api/hub/me", "/api/hub/logout", "/api/admin/users"]) {
    assert.equal(isCredentialRequest(p), false, p);
  }
});

test("each portal refreshes its session at its own address", () => {
  assert.equal(refreshPath("hub"), "/api/hub/refresh-token");
  assert.equal(refreshPath("shipper"), "/api/shipper/refresh-token");
  for (const kind of ["user", "shop", "admin"] as const) {
    assert.equal(refreshPath(kind), "/api/users/refresh-token");
  }
});

test("after a password reset staff go back to their own portal, everyone else to /login", () => {
  assert.equal(loginPathAfterReset("hub"), "/hub/login");
  assert.equal(loginPathAfterReset("shipper"), "/shipper/login");
  for (const other of [null, "", "admin", "//evil.example"]) {
    assert.equal(loginPathAfterReset(other), "/login");
  }
});

test("only a refusal ends the session; a busy or broken server does not sign anyone out", () => {
  assert.deepEqual([400, 401, 403, 404].map(endsSession), [true, true, true, true]);
  assert.deepEqual([408, 429, 500, 502, 503, 504].map(endsSession), [false, false, false, false, false, false]);
});
