import assert from "node:assert/strict";
import test from "node:test";
import { computeVoucherStatus, OPEN_ENDED } from "../lib/voucherStatus.ts";

const TODAY = "2026-12-24";

test("a switched-off voucher is expired", () => {
  assert.equal(computeVoucherStatus(false, "2026-01-01", "2027-01-01", TODAY), "expired");
});

test("an end date in the past is expired", () => {
  assert.equal(computeVoucherStatus(true, "2026-01-01", "2026-12-23", TODAY), "expired");
});

test("ending today is still active", () => {
  assert.equal(computeVoucherStatus(true, "2026-01-01", TODAY, TODAY), "active");
});

test("a start date in the future is scheduled", () => {
  assert.equal(computeVoucherStatus(true, "2026-12-25", "2027-01-01", TODAY), "scheduled");
});

test("starting today is active", () => {
  assert.equal(computeVoucherStatus(true, TODAY, "2027-01-01", TODAY), "active");
});

test("an open-ended or empty end date never expires", () => {
  assert.equal(computeVoucherStatus(true, "2026-01-01", OPEN_ENDED, TODAY), "active");
  assert.equal(computeVoucherStatus(true, "2026-01-01", "", TODAY), "active");
});
