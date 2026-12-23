"use client";

import { Eye, EyeOff, ArrowLeft, ShieldCheck, CheckCircle2 } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import Link from "next/link";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { langHeaders } from "@/lib/lang";
import { useState } from "react";
import { useTranslations } from "next-intl";

const EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];
const BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3000";

type Step = "form" | "success";

type VerifyError = { local: "passwordsMismatch" | "passwordTooShort" } | { message?: string };

export default function AdminVerifyPage() {
  const t = useTranslations("admin.verify");
  const ta = useTranslations("admin.nav");
  const tc = useTranslations("auth.common");
  const tw = useTranslations("admin.auth");
  const [step, setStep] = useState<Step>("form");
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState<VerifyError | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (password !== confirm) {
      setError({ local: "passwordsMismatch" });
      return;
    }
    if (password.length < 8) {
      setError({ local: "passwordTooShort" });
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${BASE}/api/admin/verify`, {
        method: "POST", // i18n-ignore HTTP method
        headers: { ...langHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), token: token.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setError({ message: data.message });
        return;
      }
      setStep("success");
    } catch {
      setError({});
    } finally {
      setLoading(false);
    }
  }

  const errorText = !error
    ? ""
    : "local" in error
      ? t(error.local)
      : error.message || t("fallback");

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="border-b-2 border-deep-navy bg-surface-container-lowest shrink-0">
        <div className="max-w-[1280px] mx-auto px-6 sm:px-10 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {/* i18n-ignore store name */}
            <span className="text-xl font-bold tracking-tighter text-deep-navy">ShopIn</span>
            <span className="text-[10px] font-bold uppercase tracking-widest text-red-500 bg-red-50 border border-red-200 px-2 py-0.5 rounded-full">
              {ta("adminBadge")}
            </span>
          </div>
          <div className="flex items-center gap-5">
            <LanguageSwitcher />
            <Link
              href="/admin/login"
              className="flex items-center gap-1.5 text-sm font-medium text-on-surface-variant hover:text-deep-navy transition-colors duration-150"
            >
              <ArrowLeft className="w-4 h-4" />
              {tc("backToSignIn")}
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <AnimatePresence mode="wait">
          {step === "form" ? (
            <motion.div
              key="form"
              initial={{ opacity: 0, y: 20, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.97 }}
              transition={{ duration: 0.4, ease: EASE }}
              className="w-full max-w-[440px]"
            >
              <div className="bg-surface-container-lowest border-2 border-deep-navy rounded-2xl overflow-hidden">
                <div className="h-1 bg-red-400 w-full" />

                <div className="px-8 py-10">
                  <div className="mb-8">
                    <div className="flex items-center gap-2.5 mb-4">
                      <div className="w-9 h-9 bg-deep-navy rounded-xl flex items-center justify-center shrink-0">
                        <ShieldCheck className="w-4.5 h-4.5 text-red-400" />
                      </div>
                      <div>
                        <p className="text-label-caps text-red-500">{tw("portalEyebrow")}</p>
                        <p className="text-[10px] text-on-surface-variant">{t("subtitle")}</p>
                      </div>
                    </div>
                    <h1 className="text-[2rem] font-bold leading-tight tracking-tight text-deep-navy mb-1.5">
                      {t("title")}
                    </h1>
                    <p className="text-sm text-on-surface-variant">
                      {t("intro")}
                    </p>
                  </div>

                  <form className="flex flex-col gap-5" onSubmit={handleSubmit}>
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                        {tc("emailLabel")}
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => { setEmail(e.target.value); setError(null); }}
                        placeholder={tw("emailPlaceholder")}
                        className="block w-full h-12 px-4 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                        {t("tokenLabel")}
                      </label>
                      <textarea
                        required
                        value={token}
                        onChange={(e) => { setToken(e.target.value); setError(null); }}
                        placeholder={t("tokenPlaceholder")}
                        rows={3}
                        className="block w-full px-4 py-3 border-2 border-deep-navy/30 rounded-xl bg-white text-xs text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150 resize-none font-mono leading-relaxed"
                      />
                      <p className="text-[10px] text-outline mt-1.5">
                        {t("tokenHint")}
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                        {t("newPassword")}
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? "text" : "password"}
                          required
                          value={password}
                          onChange={(e) => { setPassword(e.target.value); setError(null); }}
                          placeholder={t("passwordPlaceholder")}
                          className="block w-full h-12 px-4 pr-12 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-outline hover:text-deep-navy transition-colors p-0.5"
                          aria-label={showPassword ? tc("hidePassword") : tc("showPassword")}
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                        {tc("confirmPasswordLabel")}
                      </label>
                      <div className="relative">
                        <input
                          type={showConfirm ? "text" : "password"}
                          required
                          value={confirm}
                          onChange={(e) => { setConfirm(e.target.value); setError(null); }}
                          placeholder={t("confirmPlaceholder")}
                          className="block w-full h-12 px-4 pr-12 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirm((v) => !v)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-outline hover:text-deep-navy transition-colors p-0.5"
                          aria-label={showConfirm ? tc("hidePassword") : tc("showPassword")}
                        >
                          {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {error && (
                      <motion.p
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="text-xs font-medium text-error -mt-2"
                      >
                        {errorText}
                      </motion.p>
                    )}

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full h-12 bg-red-400 hover:bg-red-500 text-white text-sm font-bold rounded-xl border-2 border-transparent hover:border-deep-navy active:scale-[0.97] transition-all duration-150 mt-1 disabled:opacity-70"
                    >
                      {loading ? (
                        <span className="flex items-center justify-center gap-2">
                          <span className="w-28 h-0.5 bg-white/30 rounded-full overflow-hidden relative">
                            <span className="absolute inset-y-0 left-0 w-8 bg-white rounded-full animate-scan" />
                          </span>
                          {t("activating")}
                        </span>
                      ) : (
                        t("submit")
                      )}
                    </button>
                  </form>
                </div>
              </div>

              <p className="text-center text-xs text-on-surface-variant mt-5">
                {t("noInvite")}{" "}
                <Link href="/admin/register" className="font-semibold text-deep-navy hover:underline underline-offset-2">
                  {t("requestOne")}
                </Link>
              </p>
            </motion.div>
          ) : (
            <motion.div
              key="success"
              initial={{ opacity: 0, y: 20, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.97 }}
              transition={{ duration: 0.4, ease: EASE }}
              className="w-full max-w-[440px]"
            >
              <div className="bg-surface-container-lowest border-2 border-deep-navy rounded-2xl overflow-hidden">
                <div className="h-1 bg-red-400 w-full" />
                <div className="px-8 py-10">
                  <div className="w-12 h-12 bg-red-50 border-2 border-red-200 rounded-2xl flex items-center justify-center mb-6">
                    <CheckCircle2 className="w-5 h-5 text-red-500" />
                  </div>
                  <p className="text-label-caps text-red-500 mb-2">{t("doneEyebrow")}</p>
                  <h2 className="text-[1.75rem] font-bold tracking-tight text-deep-navy mb-3">
                    {t("doneTitle")}
                  </h2>
                  <p className="text-sm text-on-surface-variant mb-8 leading-relaxed">
                    {t("doneBody")}
                  </p>
                  <Link
                    href="/admin/login"
                    className="flex items-center justify-center w-full h-12 bg-red-400 hover:bg-red-500 text-white text-sm font-bold rounded-xl border-2 border-transparent hover:border-deep-navy transition-all duration-150"
                  >
                    {t("goSignIn")}
                  </Link>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}
