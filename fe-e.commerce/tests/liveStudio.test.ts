import { test } from "node:test";
import assert from "node:assert/strict";
import { studioErrorText, voucherPayload, CAPTURE_720P } from "../lib/liveStudio.ts";

test("studioErrorText maps 503 to the not-configured copy", () => {
  assert.equal(studioErrorText({ status: 503, message: "x" }, "f"), "Livestream chưa được cấu hình");
  assert.equal(studioErrorText({ status: 409, message: "Buổi live đã kết thúc" }, "f"), "Buổi live đã kết thúc");
  assert.equal(studioErrorText(null, "f"), "f");
});

test("voucherPayload validates and maps the form", () => {
  const base = { type: "fixed", value: "50000", minOrder: "", usageLimit: "" };
  assert.deepEqual(voucherPayload(base), { discountType: "fixed", discountValue: 50000 });
  assert.deepEqual(voucherPayload({ type: "percentage", value: "10", minOrder: "200000", usageLimit: "5.9" }), {
    discountType: "percentage",
    discountValue: 10,
    minOrderAmount: 200000,
    usageLimit: 5,
  });
  assert.equal(voucherPayload({ ...base, value: "0" }), null);
  assert.equal(voucherPayload({ ...base, value: "abc" }), null);
  assert.equal(voucherPayload({ ...base, type: "percentage", value: "101" }), null);
});

test("capture is capped at 720p", () => {
  assert.equal(CAPTURE_720P.video.height.max, 720);
});

test("hasEndedTrack detects a dead track", async () => {
  const { hasEndedTrack, recaptureDecision } = await import("../lib/liveStudio.ts");
  assert.equal(hasEndedTrack([{ readyState: "live" }, { readyState: "live" }]), false);
  assert.equal(hasEndedTrack([{ readyState: "live" }, { readyState: "ended" }]), true);
  assert.equal(hasEndedTrack([]), false);
  assert.equal(recaptureDecision(0), "retry");
  assert.equal(recaptureDecision(2), "retry");
  assert.equal(recaptureDecision(3), "giveup");
});

test("shouldResetRecaptures only after a capture stayed alive 10 s", async () => {
  const { shouldResetRecaptures } = await import("../lib/liveStudio.ts");
  assert.equal(shouldResetRecaptures(0), false);
  assert.equal(shouldResetRecaptures(9999), false);
  assert.equal(shouldResetRecaptures(10000), true);
});

test("uniqueByProductId keeps the first of each product", async () => {
  const { uniqueByProductId } = await import("../lib/liveStudio.ts");
  const out = uniqueByProductId([
    { productId: "a", n: 1 },
    { productId: "b", n: 2 },
    { productId: "a", n: 3 },
  ]);
  assert.deepEqual(out.map((x) => x.n), [1, 2]);
});
