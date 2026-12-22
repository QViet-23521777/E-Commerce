"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { LANGS, setLang, type Lang } from "@/lib/lang";
import { runWhenCallIdle } from "@/lib/callBusy";
import { reconnectSocket } from "@/lib/socket";

const TONES = {
  light: { active: "text-deep-navy font-extrabold", idle: "text-on-surface-variant hover:text-deep-navy", sep: "text-outline" },
  dark: { active: "text-white font-extrabold", idle: "text-white/50 hover:text-white", sep: "text-white/30" },
} as const;

export default function LanguageSwitcher({
  floating = false,
  tone = "light",
}: {
  floating?: boolean;
  tone?: "light" | "dark";
}) {
  const t = useTranslations("languageSwitcher");
  const locale = useLocale();
  const router = useRouter();
  const colors = TONES[tone];

  function choose(lang: Lang) {
    if (lang === locale) return;
    setLang(lang);
    // The socket sends its language only when it connects. A reconnect drops a
    // call that is still being set up, so it waits until no call is up.
    runWhenCallIdle(reconnectSocket);
    router.refresh();
  }

  return (
    <div
      role="group"
      aria-label={t("label")}
      className={`flex items-center gap-1.5 text-xs ${floating ? "fixed top-4 right-4 z-50" : ""}`}
    >
      {LANGS.map((lang, i) => (
        <span key={lang} className="flex items-center gap-1.5">
          {i > 0 && <span aria-hidden className={colors.sep}>|</span>}
          <button
            type="button"
            onClick={() => choose(lang)}
            aria-pressed={lang === locale}
            className={`transition-colors ${lang === locale ? colors.active : colors.idle}`}
          >
            {lang.toUpperCase()}
          </button>
        </span>
      ))}
    </div>
  );
}
