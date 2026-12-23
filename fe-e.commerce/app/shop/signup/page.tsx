"use client";

import { Eye, EyeOff, ArrowLeft, Store, ShieldCheck, RotateCw, Check } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import Link from "next/link";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { apiRequest } from "@/lib/api";
import { saveTokens } from "@/lib/auth";
import OtpInput from "@/components/OtpInput";

const EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

const PASSWORD_RULES = [
  { key: "ruleMinLength", test: (p: string) => p.length >= 8 },
  { key: "ruleUppercase", test: (p: string) => /[A-Z]/.test(p) },
  { key: "ruleNumber", test: (p: string) => /\d/.test(p) },
] as const;

type RegisterResponse = {
  success: boolean;
  data: { id: string; name: string; email: string };
  tokens: { accessToken: string };
};

type SellerVerifyResponse = {
  success: boolean;
  data: {
    tokens: { accessToken: string; refreshToken: string };
  };
};

const asAccount = (token: string) => ({
  method: "POST", // i18n-ignore HTTP method
  headers: { Authorization: `Bearer ${token}` }, // i18n-ignore HTTP header
  redirectOn401: false,
});

export default function ShopSignupPage() {
  const t = useTranslations("shop.auth.signup");
  const ts = useTranslations("shop.auth");
  const ta = useTranslations("auth.signup");
  const tl = useTranslations("auth.login");
  const tc = useTranslations("auth.common");
  const [step, setStep] = useState<"form" | "otp">("form");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");

  // The account made in the first step; its token proves the next ones are its own.
  const [account, setAccount] = useState<{ id: string; token: string } | null>(null);
  const [otp, setOtp] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((v) => v - 1), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  async function handleSubmitForm(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError(tc("passwordsDoNotMatch"));
      return;
    }
    if (!PASSWORD_RULES.every((r) => r.test(password))) {
      setError(t("passwordWeak"));
      return;
    }
    setLoading(true);
    try {
      let active = account;
      if (!active) {
        const reg = await apiRequest<RegisterResponse>("/api/users/register", {
          method: "POST", // i18n-ignore HTTP method
          body: { name, email, password },
        });
        active = { id: reg.data.id, token: reg.tokens.accessToken };
        setAccount(active);
      }
      await apiRequest("/api/sellers/create", {
        ...asAccount(active.token),
        body: { userId: active.id, address, phone },
      });
      setStep("otp");
      setResendCooldown(30);
    } catch (err: unknown) {
      const e = err as { message?: string };
      setError(e?.message || t("fallbackCreate"));
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(submittedOtp?: string) {
    const code = submittedOtp ?? otp;
    if (!account) return;
    if (code.length !== 6) {
      setError(tc("enterSixDigitCode"));
      return;
    }
    setError("");
    setLoading(true);
    try {
      const res = await apiRequest<SellerVerifyResponse>("/api/sellers/verify", {
        ...asAccount(account.token),
        body: { userId: account.id, otp: code },
      });
      const tokens = res.data?.tokens;
      if (!tokens) {
        setError(t("missingTokens"));
        setOtp("");
        return;
      }
      saveTokens(tokens.accessToken, tokens.refreshToken, "shop");
      window.location.assign("/shop/dashboard");
    } catch (err: unknown) {
      const e = err as { message?: string };
      setError(e?.message || tl("fallbackVerify"));
      setOtp("");
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    if (resendCooldown > 0 || loading || !account) return;
    setError("");
    setLoading(true);
    try {
      await apiRequest("/api/sellers/create", {
        ...asAccount(account.token),
        body: { userId: account.id, address, phone },
      });
      setResendCooldown(30);
      setOtp("");
    } catch (err: unknown) {
      const e = err as { message?: string };
      setError(e?.message || tl("fallbackResend"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="border-b-2 border-deep-navy bg-surface-container-lowest shrink-0">
        <div className="max-w-[1280px] mx-auto px-6 sm:px-10 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {/* i18n-ignore store name */}
            <span className="text-xl font-bold tracking-tighter text-deep-navy">ShopIn</span>
            <span className="text-[10px] font-bold uppercase tracking-widest text-primary bg-primary/5 border border-primary/20 px-2 py-0.5 rounded-full">
              {ts("sellerHub")}
            </span>
          </div>
          <div className="flex items-center gap-5">
            <LanguageSwitcher />
            <Link
              href="/shop/login"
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
              className="w-full max-w-[480px]"
            >
              <div className="bg-surface-container-lowest border-2 border-deep-navy rounded-2xl overflow-hidden">
                <div className="h-1 bg-primary-container w-full" />
                <div className="px-8 py-10">
                  <div className="mb-8">
                    <div className="flex items-center gap-2.5 mb-4">
                      <div className="w-9 h-9 bg-deep-navy rounded-xl flex items-center justify-center shrink-0">
                        <Store className="w-4.5 h-4.5 text-primary-container" />
                      </div>
                      <div>
                        <p className="text-label-caps text-primary">{t("openShop")}</p>
                        <p className="text-[10px] text-on-surface-variant">{t("becomeSeller")}</p>
                      </div>
                    </div>
                    <h1 className="text-[2rem] font-bold leading-tight tracking-tight text-deep-navy mb-1.5">
                      {t("title")}
                    </h1>
                    <p className="text-sm text-on-surface-variant">
                      {t("subtitle")}
                    </p>
                  </div>

                  <form className="flex flex-col gap-5" onSubmit={handleSubmitForm}>
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                        {t("shopOwnerName")}
                      </label>
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => { setName(e.target.value); setError(""); }}
                        placeholder={t("shopNamePlaceholder")}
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
                        onChange={(e) => { setEmail(e.target.value); setError(""); }}
                        placeholder={ts("sellerEmailPlaceholder")}
                        className="block w-full h-12 px-4 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                          {t("pickupAddress")}
                        </label>
                        <input
                          type="text"
                          required
                          value={address}
                          onChange={(e) => { setAddress(e.target.value); setError(""); }}
                          placeholder={t("addressPlaceholder")}
                          className="block w-full h-12 px-4 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                          {t("phone")}
                        </label>
                        <input
                          type="tel"
                          required
                          value={phone}
                          onChange={(e) => { setPhone(e.target.value); setError(""); }}
                          placeholder={t("phonePlaceholder")}
                          className="block w-full h-12 px-4 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                        {tc("passwordLabel")}
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? "text" : "password"}
                          required
                          value={password}
                          onChange={(e) => { setPassword(e.target.value); setError(""); }}
                          placeholder="••••••••"
                          className="block w-full h-12 px-4 pr-12 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? tc("hidePassword") : tc("showPassword")}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-outline hover:text-deep-navy transition-colors p-0.5"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      <ul className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                        {PASSWORD_RULES.map((r) => {
                          const ok = r.test(password);
                          return (
                            <li
                              key={r.key}
                              className={`flex items-center gap-1.5 text-[11px] font-medium ${
                                ok ? "text-primary" : "text-on-surface-variant"
                              }`}
                            >
                              <Check className={`w-3 h-3 ${ok ? "opacity-100" : "opacity-30"}`} />
                              {ta(r.key)}
                            </li>
                          );
                        })}
                      </ul>
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                        {tc("confirmPasswordLabel")}
                      </label>
                      <div className="relative">
                        <input
                          type={showConfirm ? "text" : "password"}
                          required
                          value={confirmPassword}
                          onChange={(e) => { setConfirmPassword(e.target.value); setError(""); }}
                          placeholder="••••••••"
                          className="block w-full h-12 px-4 pr-12 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirm((v) => !v)}
                          aria-label={showConfirm ? tc("hidePassword") : tc("showPassword")}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-outline hover:text-deep-navy transition-colors p-0.5"
                        >
                          {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {error && (
                      <p className="text-xs font-medium text-error -mt-2">{error}</p>
                    )}

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full h-12 bg-primary-container text-deep-navy text-sm font-bold rounded-xl border-2 border-transparent hover:border-deep-navy active:scale-[0.97] transition-all duration-150 mt-1 disabled:opacity-60"
                    >
                      {loading ? t("submitting") : t("submit")}
                    </button>
                  </form>

                  <div className="mt-6 pt-5 border-t border-outline-variant text-center">
                    <p className="text-sm text-on-surface-variant">
                      {t("alreadySeller")}{" "}
                      <Link
                        href="/shop/login"
                        className="font-bold text-deep-navy hover:text-primary transition-colors underline underline-offset-4"
                      >
                        {ta("signIn")}
                      </Link>
                    </p>
                  </div>
                </div>
              </div>

              <p className="text-center text-xs text-on-surface-variant mt-5">
                {ts.rich("agreement", {
                  link: (chunks) => <span className="underline cursor-pointer">{chunks}</span>,
                })}
              </p>
            </motion.div>
          ) : (
            <motion.div
              key="otp"
              initial={{ opacity: 0, y: 20, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.97 }}
              transition={{ duration: 0.4, ease: EASE }}
              className="w-full max-w-[440px]"
            >
              <div className="bg-surface-container-lowest border-2 border-deep-navy rounded-2xl overflow-hidden">
                <div className="h-1 bg-primary-container w-full" />
                <div className="px-8 py-10">
                  <div className="mb-8">
                    <div className="w-12 h-12 bg-primary-container/20 border-2 border-primary-container rounded-2xl flex items-center justify-center mb-5">
                      <ShieldCheck className="w-5 h-5 text-primary" />
                    </div>
                    <p className="text-label-caps text-primary mb-2">{ts("verification")}</p>
                    <h1 className="text-[2rem] font-bold leading-tight tracking-tight text-deep-navy mb-2">
                      {t("activateTitle")}
                    </h1>
                    <p className="text-sm text-on-surface-variant">
                      {t.rich("codeSentExpires", {
                        email,
                        b: (chunks) => <strong className="text-deep-navy break-all">{chunks}</strong>,
                      })}
                    </p>
                  </div>

                  <form
                    className="flex flex-col gap-5"
                    onSubmit={(e) => { e.preventDefault(); handleVerifyOtp(); }}
                  >
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-3">
                        {tc("verificationCode")}
                      </label>
                      <OtpInput
                        value={otp}
                        onChange={(v) => { setOtp(v); if (error) setError(""); }}
                        onComplete={(full) => handleVerifyOtp(full)}
                        disabled={loading}
                        error={!!error}
                      />
                    </div>

                    {error && (
                      <p className="text-xs font-medium text-error">{error}</p>
                    )}

                    <button
                      type="submit"
                      disabled={loading || otp.length !== 6}
                      className="w-full h-12 bg-primary-container text-deep-navy text-sm font-bold rounded-xl border-2 border-transparent hover:border-deep-navy active:scale-[0.97] transition-all duration-150 mt-1 disabled:opacity-60"
                    >
                      {loading ? tl("verifying") : t("activate")}
                    </button>
                  </form>

                  <div className="flex items-center justify-between mt-6 pt-5 border-t border-outline-variant">
                    <button
                      type="button"
                      onClick={() => { setStep("form"); setOtp(""); setError(""); }}
                      className="flex items-center gap-1.5 text-xs font-semibold text-on-surface-variant hover:text-deep-navy transition-colors duration-150"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      {t("editDetails")}
                    </button>
                    <button
                      type="button"
                      onClick={handleResend}
                      disabled={resendCooldown > 0 || loading}
                      className="flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline underline-offset-2 disabled:text-on-surface-variant disabled:no-underline disabled:cursor-not-allowed"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      {resendCooldown > 0 ? tl("resendIn", { seconds: resendCooldown }) : tl("resendCode")}
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}
