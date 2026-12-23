import type { CatalogEntry } from "../translate";

/** Every user-facing sentence the gateway writes itself (original wording in `en`). */
export const GATEWAY_CATALOG: readonly CatalogEntry[] = [
  { key: "auth.failed", en: "Authentication failed", vi: "Xác thực không thành công" },
  {
    key: "auth.headerMissing",
    en: "Authorization header missing or malformed",
    vi: "Thiếu hoặc sai tiêu đề xác thực",
  },
  {
    key: "auth.staffNotAllowed",
    en: "Staff accounts cannot use this API",
    vi: "Tài khoản nhân viên không dùng được API này",
  },
  {
    key: "auth.wrongPortal",
    en: "Forbidden: this account does not belong to this portal",
    vi: "Bị từ chối: tài khoản này không thuộc cổng này",
  },
  {
    key: "auth.adminRequired",
    en: "Forbidden: Admin access required",
    vi: "Bị từ chối: cần quyền quản trị viên",
  },
  {
    key: "auth.notYourAccount",
    en: "Forbidden: not your account",
    vi: "Bị từ chối: không phải tài khoản của bạn",
  },
  {
    key: "auth.noPermission",
    en: "Forbidden: You don't have permission to access this resource",
    vi: "Bị từ chối: bạn không có quyền truy cập tài nguyên này",
  },
  { key: "request.invalidJson", en: "Invalid JSON body", vi: "Nội dung JSON không hợp lệ" },
  { key: "rateLimit.tooMany", en: "Too many requests", vi: "Quá nhiều yêu cầu" },
  { key: "upstream.unavailable", en: "Upstream unavailable", vi: "Dịch vụ tạm thời không khả dụng" },
  { key: "upstream.timeout", en: "Upstream timed out", vi: "Dịch vụ phản hồi quá chậm" },
  { key: "request.invalidPath", en: "Invalid path", vi: "Đường dẫn không hợp lệ" },
  { key: "payment.invalidSignature", en: "Invalid signature", vi: "Chữ ký không hợp lệ" },
  { key: "common.notFound", en: "Not found", vi: "Không tìm thấy" },
  {
    key: "product.notFound",
    en: "Product does not exists",
    vi: "Sản phẩm không tồn tại",
  },
  {
    key: "ip.notConfigured",
    en: "Access denied: IP whitelist not configured",
    vi: "Truy cập bị từ chối: chưa cấu hình danh sách IP cho phép",
  },
  {
    key: "ip.notAllowed",
    en: "Access denied: IP not allowed",
    vi: "Truy cập bị từ chối: IP không được phép",
  },
  {
    key: "gateway.invalidSecret",
    en: "The secret code is incorrect.",
    vi: "Mã bí mật không đúng.",
    also: ["INVALID_SECRET"],
  },
];
