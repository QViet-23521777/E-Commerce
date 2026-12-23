"use client";

import { Eye, EyeOff, ArrowLeft, ShieldCheck, CheckCircle2, KeyRound } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import Link from "next/link";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { langHeaders } from "@/lib/lang";
import { adminRegisterErrorKey } from "@/lib/adminRegister";
import { useState } from "react";
import { useTranslations } from "next-intl";

const EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

type Step = "form" | "success";

type RegisterError = { code?: string; message?: string };

export default function AdminRegisterPage() {
  const t = useTranslations("admin.register");
  const ta = useTranslations("admin.nav");
  const tc = useTranslations("auth.common");
  const tw = useTranslations("admin.auth");
    const [step, setStep] = useState<Step>("form");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [secretCode, setSecretCode] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [error, setError] = useState<RegisterError | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/admin-register", {
        method: "POST", // i18n-ignore HTTP method
        headers: { ...langHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, secretCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setError({ code: data.code, message: data.message });
        return;
      }
      setStep("success");
    } catch {
      setError({});
    } finally {
      setLoading(false);
    }
  }

  const errorKey = adminRegisterErrorKey(error?.code);
  const errorText = error
    ? errorKey
      ? t(`errors.${errorKey}`)
      : error.message || t("fallback")
    : "";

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
                        <KeyRound className="w-4.5 h-4.5 text-red-400" />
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
                        {t("nameLabel")}
                      </label>
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => { setName(e.target.value); setError(null); }}
                        placeholder={t("namePlaceholder")}
                        className="block w-full h-12 px-4 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                      />
                    </div>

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
                        {t("secretLabel")}
                      </label>
                      <div className="relative">
                        <input
                          type={showSecret ? "text" : "password"}
                          required
                          value={secretCode}
                          onChange={(e) => { setSecretCode(e.target.value); setError(null); }}
                          placeholder={t("secretPlaceholder")}
                          className="block w-full h-12 px-4 pr-12 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                        />
                        <button
                          type="button"
                          onClick={() => setShowSecret((v) => !v)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-outline hover:text-deep-navy transition-colors p-0.5"
                          aria-label={showSecret ? t("hideSecret") : t("showSecret")}
                        >
                          {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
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
                          {t("sending")}
                        </span>
                      ) : (
                        t("submit")
                      )}
                    </button>
                  </form>
                </div>
              </div>

              <p className="text-center text-xs text-on-surface-variant mt-5">
                {t("haveAccount")}{" "}
                <Link href="/admin/login" className="font-semibold text-deep-navy hover:underline underline-offset-2">
                  {t("signIn")}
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
                  <p className="text-label-caps text-red-500 mb-2">{t("sentEyebrow")}</p>
                  <h2 className="text-[1.75rem] font-bold tracking-tight text-deep-navy mb-3">
                    {t("sentTitle")}
                  </h2>
                  <p className="text-sm text-on-surface-variant mb-6 leading-relaxed">
                    {t.rich("sentBody", {
                      email,
                      b: (chunks) => <strong className="text-deep-navy">{chunks}</strong>,
                    })}
                  </p>

                  <div className="bg-surface-container border border-outline-variant rounded-xl p-4 mb-6">
                    <p className="text-xs font-bold uppercase tracking-[0.1em] text-on-surface-variant mb-1">{t("nextStep")}</p>
                    <p className="text-sm text-on-surface">
                      {t.rich("nextBody", {
                        link: (chunks) => (
                          <Link href="/admin/verify" className="font-semibold text-deep-navy underline underline-offset-2">
                            {chunks}
                          </Link>
                        ),
                      })}
                    </p>
                  </div>

                  <Link
                    href="/admin/verify"
                    className="flex items-center justify-center w-full h-12 bg-red-400 hover:bg-red-500 text-white text-sm font-bold rounded-xl border-2 border-transparent hover:border-deep-navy transition-all duration-150"
                  >
                    {t("goVerify")}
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
