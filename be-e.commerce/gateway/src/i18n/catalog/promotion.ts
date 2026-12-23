import type { CatalogEntry } from "../translate";

/** promotionServices (vouchers; the buyer sees them as "Mã giảm giá"). */
export const PROMOTION_CATALOG: readonly CatalogEntry[] = [
  { key: "promotion.codeExists", vi: "Mã giảm giá này đã tồn tại", en: "This promotion code already exists", also: ["duplicate key: promotion code already exists"] },
  { key: "promotion.inactive", en: "Promotion is inactive", vi: "Mã giảm giá hiện không hoạt động" },
  { key: "promotion.notStarted", en: "Promotion has not started", vi: "Mã giảm giá chưa có hiệu lực" },
  { key: "promotion.expired", en: "Promotion has expired", vi: "Mã giảm giá đã hết hạn" },
  { key: "promotion.notApplicable", en: "Promotion is not applicable to these items", vi: "Mã giảm giá không áp dụng cho các sản phẩm này" },
  { key: "promotion.usageLimitReached", en: "Promotion usage limit reached", vi: "Mã giảm giá đã hết lượt sử dụng" },
  { key: "promotion.userLimitReached", en: "Promotion usage limit reached for this user", vi: "Bạn đã dùng hết lượt của mã giảm giá này" },
  { key: "promotion.notFound", en: "Promotion not found", vi: "Không tìm thấy mã giảm giá" },
  { key: "promotion.percentTooHigh", vi: "Mức giảm theo phần trăm không được vượt quá 100", en: "A percentage discount can't exceed 100", also: ["percentage discountValue cannot exceed 100"] },
  { key: "promotion.endBeforeStart", en: "endDate must be after startDate", vi: "Ngày kết thúc phải sau ngày bắt đầu" },
  { key: "promotion.liveManaged", vi: "Mã giảm giá này do phiên livestream quản lý", en: "This voucher is managed by its livestream", also: ["Voucher live do phiên live quản lý"] },
  { key: "promotion.minOrder", en: "Order subtotal must be at least {amount}", vi: "Đơn hàng cần đạt tối thiểu {amount}₫" },
];
