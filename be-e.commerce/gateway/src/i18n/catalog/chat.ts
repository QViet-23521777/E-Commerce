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
  { key: "chat.textRequired", vi: "text là bắt buộc", en: "The message text is required" },
  { key: "chat.textInvalid", vi: "text không hợp lệ", en: "The message text is invalid" },
  { key: "chat.shopNameInvalid", vi: "shopName không hợp lệ", en: "The shop name is invalid" },
  { key: "chat.buyerNameInvalid", vi: "buyerName không hợp lệ", en: "The buyer name is invalid" },
  { key: "chat.shopAvatarInvalid", vi: "shopAvatar không hợp lệ", en: "The shop avatar is invalid" },
  { key: "chat.productRefInvalid", vi: "productRef không hợp lệ", en: "The product reference is invalid" },
  { key: "chat.conversationIdInvalid", vi: "conversationId không hợp lệ", en: "The conversation ID is invalid" },
  { key: "chat.shopIdRequired", vi: "shopId là bắt buộc khi tạo hội thoại mới", en: "A shop ID is required to start a new conversation" },
  { key: "chat.shopIdInvalid", vi: "shopId không hợp lệ", en: "The shop ID is invalid" },
];
