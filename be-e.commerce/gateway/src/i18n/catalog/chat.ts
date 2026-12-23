import type { CatalogEntry } from "../translate";

/** chatServices. The service writes Vietnamese, so `vi` is the original wording. */
export const CHAT_CATALOG: readonly CatalogEntry[] = [
  { key: "chat.listFailed", vi: "Lỗi khi lấy danh sách hội thoại", en: "Couldn't load your conversations" },
  { key: "chat.sendFailed", vi: "Lỗi khi gửi tin nhắn", en: "Couldn't send the message" },
  { key: "chat.messagesFailed", vi: "Lỗi khi lấy tin nhắn", en: "Couldn't load the messages" },
  { key: "chat.markReadFailed", vi: "Lỗi khi đánh dấu đã đọc", en: "Couldn't mark the conversation as read" },
  { key: "chat.conversationNotFound", vi: "Không tìm thấy hội thoại", en: "Conversation not found" },
  { key: "chat.forbidden", vi: "Không có quyền truy cập hội thoại", en: "You don't have access to this conversation" },
  { key: "chat.cannotMessageSelf", vi: "Không thể tự nhắn tin cho chính mình", en: "You can't message yourself" },
  { key: "chat.textRequired", vi: "Vui lòng nhập nội dung tin nhắn", en: "Please enter a message", also: ["text là bắt buộc"] },
  { key: "chat.textInvalid", vi: "Nội dung tin nhắn không hợp lệ", en: "The message is invalid", also: ["text không hợp lệ"] },
  { key: "chat.shopNameInvalid", vi: "Tên cửa hàng không hợp lệ", en: "The shop name is invalid", also: ["shopName không hợp lệ"] },
  { key: "chat.buyerNameInvalid", vi: "Tên người mua không hợp lệ", en: "The buyer name is invalid", also: ["buyerName không hợp lệ"] },
  { key: "chat.shopAvatarInvalid", vi: "Ảnh đại diện cửa hàng không hợp lệ", en: "The shop avatar is invalid", also: ["shopAvatar không hợp lệ"] },
  { key: "chat.productRefInvalid", vi: "Sản phẩm đính kèm không hợp lệ", en: "The attached product is invalid", also: ["productRef không hợp lệ"] },
  { key: "chat.conversationIdInvalid", vi: "Hội thoại không hợp lệ", en: "The conversation is invalid", also: ["conversationId không hợp lệ"] },
  { key: "chat.shopIdRequired", vi: "Cần chọn cửa hàng để bắt đầu hội thoại mới", en: "Choose a shop to start a new conversation", also: ["shopId là bắt buộc khi tạo hội thoại mới"] },
  { key: "chat.shopIdInvalid", vi: "Cửa hàng không hợp lệ", en: "The shop is invalid", also: ["shopId không hợp lệ"] },
];
