"use client";

import { useState } from "react";
import Link from "next/link";
import { Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { PORTAL_ACCENT, PORTAL_NAME_KEY, PortalEyebrow } from "@/components/StaffHeader";
import { apiRequest } from "@/lib/api";
import { translateOr } from "@/lib/i18nKeys";
import { saveTokens, type StaffPortal } from "@/lib/auth";

const INPUT =
  "block w-full h-12 px-4 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150";
const LABEL = "block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2";

type LoginError = { message: string; code?: string } | { local: "tooMany" | "failed" };

// The gateway sends the server's sentence in the user's language, and sometimes
// a bare code (INVALID_CREDENTIALS…): a known code is translated at render time.
// A local fallback is kept as a key, never as a sentence.
function loginError(e: unknown): LoginError {
  const { status, message, code } = (e ?? {}) as { status?: number; message?: string; code?: string };
  if (typeof message === "string" && message.trim()) return { message, code };
  if (status === 429) return { local: "tooMany" };
  return { local: "failed" };
}

/** Sign-in for hub workers and shippers: email and password, no OTP step. */
export default function StaffLogin({ portal }: { portal: StaffPortal }) {
  const t = useTranslations("staff");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<LoginError | null>(null);
  const errorText = error
    ? "local" in error
      ? t(`login.${error.local}`)
      : translateOr(t, `login.error.${error.code ?? error.message}`, error.message)
    : "";
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { tokens } = await apiRequest<{ tokens: { accessToken: string; refreshToken: string } }>(
        `/api/${portal}/login`,
        { method: "POST", body: { email, password } }, // i18n-ignore HTTP method
      );
      saveTokens(tokens.accessToken, tokens.refreshToken, portal);
      window.location.assign(`/${portal}`);
    } catch (err) {
      setError(loginError(err));
      setLoading(false);
    }
  }

  return (
    <main className="min-h-[calc(100vh-4rem)] bg-background flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-[440px] bg-surface-container-lowest border-2 border-deep-navy rounded-2xl overflow-hidden">
        <div className={`h-1 w-full ${PORTAL_ACCENT[portal].bar}`} />
        <div className="px-8 py-10">
          <PortalEyebrow portal={portal}>{t(PORTAL_NAME_KEY[portal])}</PortalEyebrow>
          <h1 className="text-[2rem] font-bold leading-tight tracking-tight text-deep-navy mb-2">{t("login.title")}</h1>
          <p className="text-sm text-on-surface-variant mb-8">{t("login.subtitle")}</p>

          <form className="flex flex-col gap-5" onSubmit={submit}>
            <div>
              <label htmlFor="staff-email" className={LABEL}>
                {t("login.email")}
              </label>
              <input
                id="staff-email"
                type="email"
                required
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={INPUT}
              />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="staff-password" className={LABEL}>
                  {t("login.password")}
                </label>
                <Link
                  href={`/forgot-password?portal=${portal}`}
                  className={`text-xs font-semibold hover:underline underline-offset-2 mb-2 ${PORTAL_ACCENT[portal].text}`}
                >
                  {t("login.forgot")}
                </Link>
              </div>
              <div className="relative">
                <input
                  id="staff-password"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={`${INPUT} pr-12`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? t("login.hidePassword") : t("login.showPassword")}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-outline hover:text-deep-navy p-0.5"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            {errorText && (
              <p role="alert" className="text-xs font-medium text-error -mt-2">
                {errorText}
              </p>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full h-12 bg-primary-container text-deep-navy text-sm font-bold rounded-xl border-2 border-transparent hover:border-deep-navy active:scale-[0.97] transition-all duration-150 mt-1 disabled:opacity-60"
            >
              {loading ? t("login.submitting") : t("login.submit")}
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}
