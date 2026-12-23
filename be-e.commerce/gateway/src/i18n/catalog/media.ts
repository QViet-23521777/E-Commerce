import type { CatalogEntry } from "../translate";

/**
 * mediaServices (live studio and calls). Most live sentences are Vietnamese, most call
 * sentences are English, so `vi` or `en` is the original wording depending on the entry.
 */
export const MEDIA_CATALOG: readonly CatalogEntry[] = [
  // live
  { key: "media.liveNotFound", vi: "Không tìm thấy buổi live", en: "Live stream not found" },
  { key: "media.liveForbidden", vi: "Bạn không có quyền với buổi live này", en: "You don't have access to this live stream" },
  { key: "media.liveEnded", vi: "Buổi live đã kết thúc", en: "This live stream has ended" },
  { key: "media.liveNotStarted", vi: "Buổi live chưa bắt đầu", en: "The live stream hasn't started yet" },
  { key: "media.liveUnconfigured", vi: "Livestream chưa được cấu hình", en: "Live streaming isn't set up yet" },
  { key: "media.titleLength", vi: "Tiêu đề phải từ 1 đến {max} ký tự", en: "The title must be 1 to {max} characters" },
  { key: "media.productNotYours", vi: "Sản phẩm không thuộc shop của bạn", en: "This product doesn't belong to your shop" },
  { key: "media.voucherInvalid", vi: "Voucher không hợp lệ", en: "The voucher is invalid" },
  { key: "media.voucherFailed", vi: "Không tạo được voucher", en: "Couldn't create the voucher" },
  { key: "media.voucherDuplicateCode", vi: "Mã voucher đã tồn tại", en: "This voucher code already exists" },
  { key: "media.messagesInvalid", vi: "messages không hợp lệ", en: "The messages are invalid" },
  { key: "media.countInvalid", vi: "count không hợp lệ", en: "The count is invalid" },
  { key: "media.loginRequired", vi: "Bạn cần đăng nhập", en: "You need to sign in" },
  { key: "media.sellerOnly", vi: "Chỉ người bán mới có quyền này", en: "Only sellers can do this" },
  // calls
  { key: "media.callSocketInvalid", vi: "Phiên kết nối không hợp lệ", en: "Invalid socket id" },
  { key: "media.callChatUnavailable", vi: "Dịch vụ chat tạm thời không khả dụng", en: "Chat service unavailable" },
  { key: "media.callNotParticipant", vi: "Bạn không tham gia hội thoại này", en: "Not a participant" },
  { key: "media.callSelf", vi: "Bạn không thể tự gọi cho chính mình", en: "Cannot call yourself" },
  { key: "media.callBusy", vi: "Người này đang bận", en: "This person is busy" },
  { key: "media.callNotFound", vi: "Không tìm thấy cuộc gọi", en: "Call not found" },
  { key: "media.callWrongState", vi: "Cuộc gọi không ở trạng thái cho phép thao tác này", en: "Call is not in a state that allows this" },
  { key: "media.callNotAccepted", vi: "Cuộc gọi chưa được chấp nhận", en: "Call is not accepted" },
  { key: "media.callFieldsRequired", vi: "Thiếu conversationId hoặc socketId", en: "conversationId and socketId are required" },
  { key: "media.socketIdRequired", vi: "Thiếu socketId", en: "socketId is required" },
];
