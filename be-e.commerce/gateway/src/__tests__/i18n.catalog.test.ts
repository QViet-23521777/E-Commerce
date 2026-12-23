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

test("user catalog: Vietnamese original goes to English, English original to Vietnamese", () => {
  const translate = createTranslator(CATALOG);
  assert.deepEqual(translate("Email đã được dùng cho tài khoản khác", "en"), {
    text: "This email is already used by another account",
    key: "user.emailExists",
  });
  assert.deepEqual(translate("User logged in successfully", "vi"), {
    text: "Đăng nhập thành công",
    key: "user.loggedIn",
  });
  // A bare error code from userServices becomes a sentence and keeps its key.
  assert.deepEqual(translate("OTP_EXPIRED", "vi"), { text: "Mã xác minh đã hết hạn", key: "user.otpExpired" });
  assert.equal(translate("Unauthorized", "vi").key, "common.unauthorized");
});

test("a template with a variable keeps the value (no userServices sentence has one yet)", () => {
  const translate = createTranslator([
    ...CATALOG,
    { key: "test.rolesMissing", en: "Role {role} is missing", vi: "Thiếu vai trò {role}" },
  ]);
  assert.deepEqual(translate("Role seller is missing", "vi"), { text: "Thiếu vai trò seller", key: "test.rolesMissing" });
});

test("buyer-facing services: Vietnamese original to English, English original to Vietnamese, template, shared", () => {
  const translate = createTranslator(CATALOG);
  assert.deepEqual(translate("Lỗi khi lấy giỏ hàng", "en"), { text: "Couldn't load your cart", key: "cart.loadFailed" });
  assert.deepEqual(translate("Promotion has expired", "vi"), { text: "Mã giảm giá đã hết hạn", key: "promotion.expired" });
  assert.deepEqual(translate("Minimum redemption is 100 points", "vi"), {
    text: "Cần đổi tối thiểu 100 điểm",
    key: "payment.minRedeem",
  });
  assert.deepEqual(translate("Đã flush 7 events", "en"), { text: "Flushed 7 events", key: "activity.flushed" });
  // The sentence paymentServices raises when MoMo fails (momo.service.ts PAYMENT_FAILED_MESSAGE).
  assert.deepEqual(translate("Payment failed, please try again", "vi"), {
    text: "Thanh toán thất bại, vui lòng thử lại",
    key: "payment.failedGeneric",
  });
  // Sentences shared by several services resolve to one common entry.
  assert.equal(translate("orderId là bắt buộc", "en").text, "orderId is required");
  assert.equal(translate("Lỗi hệ thống", "en").key, "common.internalError");
  assert.equal(translate("Internal server error", "vi").key, "common.internalError");
});

test("media: Vietnamese original to English, English original to Vietnamese, title template", () => {
  const translate = createTranslator(CATALOG);
  assert.deepEqual(translate("Buổi live đã kết thúc", "en"), { text: "This live stream has ended", key: "media.liveEnded" });
  assert.deepEqual(translate("Call not found", "vi"), { text: "Không tìm thấy cuộc gọi", key: "media.callNotFound" });
  assert.deepEqual(translate("Tiêu đề phải từ 1 đến 120 ký tự", "en"), {
    text: "The title must be 1 to 120 characters",
    key: "media.titleLength",
  });
});

test("tracking count and media sign-in read correctly in English", () => {
  const translate = createTranslator(CATALOG);
  const bigEnough = translate("Không ai chở đủ 1 kiện, hãy chia nhỏ", "en");
  assert.equal(bigEnough.key, "tracking.noCarrierBigEnough");
  assert.ok(!bigEnough.text.includes("1 parcels"), bigEnough.text);
  assert.equal(bigEnough.text, "No one can carry 1 parcel(s), split them up");
  assert.deepEqual(translate("Bạn cần đăng nhập", "en"), { text: "You need to sign in", key: "media.loginRequired" });
});

// Originals that live only as plain literals in mediaServices, where missing.ts cannot see them.
test("media originals added by hand translate to en", () => {
  const translate = createTranslator(CATALOG);
  const originals: [string, string, string][] = [
    ["media.liveUnconfigured", "Livestream chưa được cấu hình", "Live streaming isn't set up yet"],
    ["media.liveNotStarted", "Buổi live chưa bắt đầu", "The live stream hasn't started yet"],
    ["media.productNotYours", "Sản phẩm không thuộc shop của bạn", "This product doesn't belong to your shop"],
    ["media.voucherFailed", "Không tạo được voucher", "Couldn't create the voucher"],
    ["media.voucherDuplicateCode", "Mã voucher đã tồn tại", "This voucher code already exists"],
  ];
  for (const [key, vi, en] of originals) {
    assert.deepEqual(translate(vi, "en"), { text: en, key });
    assert.equal(translate(vi, "vi").text, vi);
  }
});

test("every entry's own text translates back to that entry (no entry shadows another)", () => {
  const translate = createTranslator(CATALOG);
  const sample = (s: string) => s.replace(/\{([A-Za-z_$][\w$]*)\}/g, (_m, name: string) => `zq${name}`);
  const wrong: string[] = [];
  for (const e of CATALOG) {
    for (const [source, to] of [[e.vi, "en"], [e.en, "vi"]] as const) {
      const got = translate(sample(source), to).key;
      if (got !== e.key) wrong.push(`${e.key} <- ${got ?? "none"}: ${source}`);
    }
  }
  assert.deepEqual(wrong, []);
});
