import type { CatalogEntry } from "../translate";

/** mailServices: the result of each email send. The source sentences are English. */
export const MAIL_CATALOG: readonly CatalogEntry[] = [
  { key: "mail.verificationSent", en: "Verification email sent successfully", vi: "Đã gửi email xác minh" },
  { key: "mail.verificationFailed", en: "Failed to send verification email", vi: "Không gửi được email xác minh" },
  { key: "mail.resetSent", en: "Reset password email sent successfully", vi: "Email đặt lại mật khẩu đã được gửi" },
  { key: "mail.resetFailed", en: "Failed to send reset password email", vi: "Không gửi được email đặt lại mật khẩu" },
  { key: "mail.loginNoticeSent", en: "Login notification email sent successfully", vi: "Đã gửi email thông báo đăng nhập" },
  { key: "mail.loginNoticeFailed", en: "Failed to send login notification email", vi: "Không gửi được email thông báo đăng nhập" },
  { key: "mail.sellerVerificationSent", en: "Seller account verification email sent successfully", vi: "Đã gửi email xác minh tài khoản người bán" },
  { key: "mail.sellerVerificationFailed", en: "Failed to send seller account verification email", vi: "Không gửi được email xác minh tài khoản người bán" },
  { key: "mail.adminAccountSent", en: "Admin account email sent successfully", vi: "Đã gửi email tài khoản quản trị viên" },
  { key: "mail.adminAccountFailed", en: "Failed to send admin account email", vi: "Không gửi được email tài khoản quản trị viên" },
];
