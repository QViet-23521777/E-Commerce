"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ShieldCheck, Loader2, Check, AlertCircle } from "lucide-react";
import { apiRequest } from "@/lib/api";

type ProfileResponse = {
  success: boolean;
  data: { twoFactorEnabled?: boolean };
};

type SaveState = "idle" | "saving" | "saved" | "error";

/**
 * Self-contained card that reads and flips the signed-in account's
 * `twoFactorEnabled` setting via GET/PUT `/api/users/profile`. Works for buyer,
 * seller, and admin tokens (the gateway auth guard is role-agnostic).
 *
 * When ON, login emails a 6-digit code (the second-factor step). When OFF,
 * login signs in directly — faster, but no email verification.
 */
export default function TwoFactorToggle({
  className = "",
}: {
  className?: string;
}) {
  const t = useTranslations("auth.twoFactor");
  const tCommon = useTranslations("common");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  // null = no error; message "" = no backend text, show the fallback (translated at render).
  const [loadError, setLoadError] = useState<{ message: string } | null>(null);
  const [save, setSave] = useState<SaveState>("idle");

  useEffect(() => {
    let cancelled = false;
    apiRequest<ProfileResponse>("/api/users/profile", { method: "GET" }) // i18n-ignore HTTP method
      .then((res) => {
        if (!cancelled) setEnabled(res.data.twoFactorEnabled !== false);
      })
      .catch((e) => {
        if (!cancelled)
          setLoadError({ message: (e as { message?: string })?.message ?? "" });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggle() {
    if (enabled === null || save === "saving") return;
    const next = !enabled;
    setEnabled(next); // optimistic
    setSave("saving");
    try {
      await apiRequest("/api/users/profile", {
        method: "PUT", // i18n-ignore HTTP method
        body: { twoFactorEnabled: next },
      });
      setSave("saved");
      setTimeout(() => setSave("idle"), 2000);
    } catch (e) {
      setEnabled(!next); // revert
      setSave("error");
      setTimeout(() => setSave("idle"), 3000);
      void e;
    }
  }

  return (
    <div
      className={`bg-surface-container-lowest border-2 border-deep-navy rounded-2xl overflow-hidden ${className}`}
    >
      <div className="h-1 bg-primary-container w-full" />
      <div className="px-6 py-6">
        <div className="flex items-start gap-4">
          <div className="w-11 h-11 shrink-0 bg-primary-container/20 border-2 border-primary-container rounded-xl flex items-center justify-center">
            <ShieldCheck className="w-5 h-5 text-primary" />
          </div>

          <div className="flex-1 min-w-0">
            <p className="text-label-caps text-primary mb-1">{t("eyebrow")}</p>
            <h3 className="text-headline-md text-deep-navy leading-tight">
              {t("title")}
            </h3>
            <p className="text-sm text-on-surface-variant mt-1.5 max-w-md">
              {t("description")}
            </p>

            {/* Status line */}
            <div className="h-5 mt-3 flex items-center gap-1.5 text-xs font-semibold">
              {save === "saving" && (
                <span className="flex items-center gap-1.5 text-on-surface-variant">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> {tCommon("saving")}
                </span>
              )}
              {save === "saved" && (
                <span className="flex items-center gap-1.5 text-primary">
                  <Check className="w-3.5 h-3.5" /> {t("saved")}
                </span>
              )}
              {save === "error" && (
                <span className="flex items-center gap-1.5 text-error">
                  <AlertCircle className="w-3.5 h-3.5" /> {t("saveFailed")}
                </span>
              )}
              {save === "idle" && enabled !== null && (
                <span className="text-on-surface-variant">
                  {enabled ? t("on") : t("off")}
                </span>
              )}
            </div>
          </div>

          {/* Toggle switch */}
          <button
            type="button"
            role="switch"
            aria-checked={enabled === true}
            aria-label={t("toggleLabel")}
            disabled={loading || enabled === null || !!loadError}
            onClick={toggle}
            className={`relative shrink-0 mt-1 w-14 h-8 rounded-full border-2 transition-colors duration-200 disabled:opacity-50 disabled:cursor-not-allowed ${
              enabled
                ? "bg-primary-container border-deep-navy"
                : "bg-surface-container border-outline"
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-deep-navy transition-transform duration-200 ${
                enabled ? "translate-x-6" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        {loadError && (
          <p className="mt-4 text-xs font-medium text-error">{loadError.message || t("loadFailed")}</p>
        )}
      </div>
    </div>
  );
}
