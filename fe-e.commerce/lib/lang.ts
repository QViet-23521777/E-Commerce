export const LANGS = ["vi", "en"] as const;
export type Lang = (typeof LANGS)[number];

export const DEFAULT_LANG: Lang = "vi";
export const LANG_COOKIE = "lang";

export function parseLang(value: unknown): Lang {
  return value === "vi" || value === "en" ? value : DEFAULT_LANG;
}

export function readLangCookie(cookieHeader: string | null | undefined): Lang {
  if (!cookieHeader) return DEFAULT_LANG;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === LANG_COOKIE) {
      return parseLang(part.slice(idx + 1).trim());
    }
  }
  return DEFAULT_LANG;
}

export function langCookie(lang: Lang): string {
  return `${LANG_COOKIE}=${lang}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

export function currentLang(): Lang {
  if (typeof document === "undefined") return DEFAULT_LANG;
  return readLangCookie(document.cookie);
}

export function langHeaders(): { "Accept-Language": Lang } {
  return { "Accept-Language": currentLang() };
}

export function setLang(lang: Lang): void {
  if (typeof document === "undefined") return;
  document.cookie = langCookie(lang);
}

export function intlLocale(lang: Lang): "vi-VN" | "en-US" {
  return lang === "en" ? "en-US" : "vi-VN";
}
