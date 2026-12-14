import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { safeRedirect } from "../lib/safeRedirect.ts";

describe("safeRedirect", () => {
  it("keeps same-origin paths with a query", () => {
    assert.equal(safeRedirect("/checkout?voucher=LIVE123"), "/checkout?voucher=LIVE123");
    assert.equal(safeRedirect("/orders"), "/orders");
  });
  it("falls back to / for missing or external targets", () => {
    for (const v of [null, "", "https://evil.com", "//evil.com", "/\\evil.com", "evil.com", "javascript:alert(1)"]) {
      assert.equal(safeRedirect(v), "/");
    }
  });
});

describe("safeRedirect (whitespace-stripping bypasses)", () => {
  it("rejects tab/newline tricks the URL parser would strip", () => {
    for (const v of ["/\t/evil.com", "/\n/evil.com", "/\r/evil.com", "//evil.com", "https://evil.com"]) {
      assert.equal(safeRedirect(v), "/");
    }
  });
  it("keeps path, search and hash", () => {
    assert.equal(safeRedirect("/checkout?voucher=LIVE1"), "/checkout?voucher=LIVE1");
    assert.equal(safeRedirect("/a/b?x=1#h"), "/a/b?x=1#h");
  });
});
