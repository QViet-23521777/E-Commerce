import { createTranslator, type CatalogEntry, type Lang } from "./translate";

export const CATALOG: readonly CatalogEntry[] = [
  { key: "socket.rateLimited", vi: "Bạn gửi quá nhanh, chờ chút nhé", en: "You're sending too fast, please wait a moment" },
  { key: "socket.loginToChat", vi: "Đăng nhập để chat", en: "Log in to chat" },
  { key: "socket.unavailable", vi: "Dịch vụ tạm thời không khả dụng", en: "Service temporarily unavailable" },
  { key: "socket.liveEnded", vi: "Buổi live đã kết thúc", en: "This live stream has ended" },
  { key: "socket.liveNotStarted", vi: "Buổi live chưa bắt đầu", en: "The live stream hasn't started yet" },
];

const translate = createTranslator(CATALOG);

export function socketLang(value: unknown): Lang {
  return value === "en" ? "en" : "vi";
}

export function localizedError(
  socket: { data: { lang?: Lang } },
  message: string,
): { message: string; code?: string } {
  const { text, key } = translate(message, socket.data.lang ?? "vi");
  return key ? { message: text, code: key } : { message: text };
}
