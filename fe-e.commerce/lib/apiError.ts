// Pure and import-free so node --test can load it (lib/api.ts cannot be).
const NETWORK_TEXT = {
  vi: "Không kết nối được máy chủ, vui lòng thử lại", // i18n-ignore translation table
  en: "Can't reach the server, please try again", // i18n-ignore translation table
} as const;

/** What a failed fetch (offline, DNS, CORS) throws, in the given language. */
export function toNetworkError(lang: "vi" | "en"): { status: 0; code: "NETWORK_ERROR"; message: string } {
  return { status: 0, code: "NETWORK_ERROR", message: NETWORK_TEXT[lang] };
}
