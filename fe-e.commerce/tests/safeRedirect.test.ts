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
