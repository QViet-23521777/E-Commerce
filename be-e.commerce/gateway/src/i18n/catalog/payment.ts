import type { CatalogEntry } from "../translate";

/** paymentServices (checkout, MoMo/VNPay, wallet, order fulfilment). */
export const PAYMENT_CATALOG: readonly CatalogEntry[] = [
  // Third-party failures are replaced by this sentence in paymentServices (momo.service.ts).
  { key: "payment.failedGeneric", en: "Payment failed, please try again", vi: "Thanh toán thất bại, vui lòng thử lại" },
  { key: "payment.notConfigured", en: "{key} is not configured", vi: "Chưa cấu hình {key}" },

  // Requests
  { key: "payment.actionRequired", vi: "Thiếu thao tác cần thực hiện", en: "An action is required", also: ["action is required"] },
  { key: "payment.trackingNoInvalid", vi: "Mã vận đơn không hợp lệ", en: "The tracking number is invalid", also: ["trackingNo must be a string without NUL"] },
  { key: "payment.userIdRequired", en: "userId is required", vi: "Thiếu mã người dùng" },
  { key: "payment.invalidUserId", en: "Invalid userId", vi: "Mã người dùng không hợp lệ" },
  { key: "payment.amountRequired", vi: "Cần có số tiền khi không có sản phẩm", en: "An amount is required when there are no items", also: ["amount is required when items are not provided"] },
  { key: "payment.productNotFound", en: "Product not found", vi: "Không tìm thấy sản phẩm" },
  { key: "payment.productFetchFailed", en: "Unable to fetch product {productId}", vi: "Không lấy được sản phẩm {productId}" },
  { key: "payment.buyInventoryFailed", en: "Failed to buy inventory", vi: "Không trừ được hàng trong kho" },
  { key: "payment.restoreInventoryFailed", en: "Failed to restore inventory", vi: "Không hoàn lại được hàng vào kho" },

  // MoMo / VNPay callbacks
  { key: "payment.invalidIpn", en: "Invalid IPN payload", vi: "Dữ liệu thông báo thanh toán không hợp lệ" },
  { key: "payment.invalidMomoSignature", en: "Invalid MoMo IPN signature", vi: "Chữ ký thông báo MoMo không hợp lệ" },
  { key: "payment.partnerMismatch", en: "Partner code mismatch", vi: "Mã đối tác không khớp" },
  { key: "payment.amountMismatch", en: "Payment amount mismatch", vi: "Số tiền thanh toán không khớp" },
  { key: "payment.notFound", en: "Payment not found", vi: "Không tìm thấy giao dịch thanh toán" },
  { key: "payment.invalidCallback", en: "Invalid callback", vi: "Dữ liệu trả về từ cổng thanh toán không hợp lệ" },
  { key: "payment.invalidAmount", en: "Invalid amount", vi: "Số tiền không hợp lệ" },
  { key: "payment.orderBeingProcessed", en: "Order is being processed", vi: "Đơn hàng đang được xử lý" },

  // Orders
  { key: "payment.orderBusy", en: "Order is busy, retry", vi: "Đơn hàng đang được xử lý, vui lòng thử lại" },
  { key: "payment.invalidAction", en: "Invalid fulfillment action", vi: "Thao tác xử lý đơn hàng không hợp lệ" },
  { key: "payment.orderNotPaid", en: "Order is not paid", vi: "Đơn hàng chưa được thanh toán" },
  { key: "payment.orderCancelled", en: "Order is cancelled", vi: "Đơn hàng đã bị hủy" },
  { key: "payment.cannotConfirm", en: 'Cannot confirm an order in status "{status}"', vi: 'Không thể xác nhận đơn hàng ở trạng thái "{status}"' },
  { key: "payment.cannotShip", en: 'Cannot ship an order in status "{status}"', vi: 'Không thể giao đơn hàng ở trạng thái "{status}"' },
  { key: "payment.cannotDeliver", en: 'Cannot deliver an order in status "{status}"', vi: 'Không thể xác nhận đã giao đơn hàng ở trạng thái "{status}"' },
  { key: "payment.cannotCancel", en: 'Cannot cancel an order that is already "{status}"', vi: 'Không thể hủy đơn hàng đang ở trạng thái "{status}"' },
  // Generic form of the four above; it must stay after them, or it would win the match.
  { key: "payment.cannotAdvanceOrder", en: 'Cannot {action} an order in status "{fulfillmentStatus}"', vi: 'Không thể {action} đơn hàng đang ở trạng thái "{fulfillmentStatus}"' },
  {
    key: "payment.carrierTooLate",
    vi: "Đơn đã được giao cho đơn vị vận chuyển, không thể hủy",
    also: ["Đơn đã được giao cho đơn vị vận chuyển, không thể huỷ"],
    en: "The order has already been handed to the carrier and can't be cancelled",
  },
  {
    key: "payment.trackingUnavailable",
    vi: "Không hủy được đơn lúc này, vui lòng thử lại",
    also: ["Không huỷ được đơn lúc này, vui lòng thử lại"],
    en: "Can't cancel the order right now, please try again",
  },

  // Wallet
  { key: "payment.insufficientBalance", en: "Insufficient balance", vi: "Số dư ví không đủ" },
  { key: "payment.balanceLimit", en: "Balance limit exceeded", vi: "Số dư ví vượt quá hạn mức cho phép" },
  { key: "payment.amountPositive", en: "amount must be a positive number", vi: "Số tiền phải lớn hơn 0" },
  { key: "payment.pointsPositive", en: "points must be a positive integer", vi: "Số điểm phải là số nguyên dương" },
  { key: "payment.insufficientPoints", en: "Insufficient points", vi: "Bạn không đủ điểm" },
  { key: "payment.minRedeem", en: "Minimum redemption is {points} points", vi: "Cần đổi tối thiểu {points} điểm" },
  { key: "payment.redeemStep", en: "Points must be redeemed in multiples of {points}", vi: "Số điểm đổi phải là bội số của {points}" },
];
