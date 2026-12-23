import type { CatalogEntry } from "../translate";

/** Sentences several services share (original wording in `en`). */
export const COMMON_CATALOG: readonly CatalogEntry[] = [
  { key: "common.unauthorized", en: "Unauthorized", vi: "Bạn cần đăng nhập để tiếp tục" },
  { key: "common.forbidden", en: "Forbidden", vi: "Bạn không có quyền thực hiện thao tác này", also: ["Bạn không có quyền thực hiện"] },
  { key: "common.adminRequired", en: "Admin access required", vi: "Cần quyền quản trị viên" },
  { key: "common.databaseUnavailable", en: "Database unavailable", vi: "Cơ sở dữ liệu tạm thời không khả dụng" },
  { key: "common.databaseNotConfigured", en: "DATABASE_URL is not set", vi: "Hệ thống chưa được cấu hình cơ sở dữ liệu" },
  {
    key: "common.internalError",
    en: "Internal error",
    vi: "Đã xảy ra lỗi hệ thống",
    also: ["Internal server error", "Lỗi hệ thống", "Database error"],
  },
  { key: "common.orderNotFound", en: "Order not found", vi: "Không tìm thấy đơn hàng" },
  { key: "common.orderIdRequired", en: "orderId is required", vi: "Thiếu mã đơn hàng", also: ["orderId là bắt buộc"] },
];
