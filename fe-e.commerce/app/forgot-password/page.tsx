"use client";

import { ArrowLeft, CheckCircle, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import Link from "next/link";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { Suspense, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import Footer from "@/components/Footer";
import { apiRequest } from "@/lib/api";
import { loginPathAfterReset } from "@/lib/authPaths";
import { translateOr } from "@/lib/i18nKeys";
import OtpInput from "@/components/OtpInput";

const EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

function ResetPasswordCard({
  resetToken,
  emailHint,
  loginPath,
}: {
  resetToken: string;
  emailHint?: string;
  loginPath: string;
}) {
  const t = useTranslations("auth.forgotPassword");
  const tc = useTranslations("auth.common");
  // Codes from the backend get our wording; anything else is shown as received.
  const authError = (msg: string | undefined) => (msg ? translateOr(t, `errors.${msg}`, msg) : null);
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [resetDone, setResetDone] = useState(false);

  // Back to the login page by itself, after a moment to read the message.
  useEffect(() => {
    if (!resetDone) return;
    const t = setTimeout(() => window.location.assign(loginPath), 3000);
    return () => clearTimeout(t);
  }, [resetDone, loginPath]);

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (otp.length !== 6) { setError(tc("enterSixDigitCode")); return; }
    if (newPassword.length < 8) { setError(t("passwordMinLength")); return; }
    if (newPassword !== confirmPassword) { setError(tc("passwordsDoNotMatch")); return; }

    setLoading(true);
    try {
      // Step 1: verify the OTP against the reset token
      await apiRequest(`/api/users/verify-resetpassword?token=${encodeURIComponent(resetToken)}`, {
        method: "POST", // i18n-ignore HTTP method
        body: { otp },
      });
      // Step 2: change the password (no oldPassword needed for reset flow)
      await apiRequest("/api/users/change-password", {
        method: "POST", // i18n-ignore HTTP method
        body: { token: resetToken, newPassword },
      });
      setResetDone(true);
    } catch (err: unknown) {
      const e = err as { message?: string };
      setError(authError(e?.message) ?? t("resetFailed"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="border-b-2 border-deep-navy bg-surface-container-lowest shrink-0">
        <div className="max-w-[1280px] mx-auto px-6 sm:px-10 h-16 flex items-center justify-between">
          <Link href="/" className="text-xl font-bold tracking-tighter text-deep-navy">
            {/* i18n-ignore store name */}
            ShopIn
          </Link>
          <LanguageSwitcher />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <AnimatePresence mode="wait">
          {!resetDone ? (
            <motion.div
              key="reset-form"
              initial={{ opacity: 0, y: 20, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -12, scale: 0.97 }}
              transition={{ duration: 0.45, ease: EASE }}
              className="w-full max-w-[440px]"
            >
              <div className="bg-surface-container-lowest border-2 border-deep-navy rounded-2xl overflow-hidden">
                <div className="h-1 bg-primary-container w-full" />
                <div className="px-8 py-10">
                  <div className="mb-8">
                    <div className="w-12 h-12 bg-primary-container/20 border-2 border-primary-container rounded-2xl flex items-center justify-center mb-5">
                      <ShieldCheck className="w-5 h-5 text-primary" />
                    </div>
                    <p className="text-label-caps text-primary mb-2">{t("resetEyebrow")}</p>
                    <h1 className="text-[2rem] font-bold leading-tight tracking-tight text-deep-navy mb-2">
                      {t("setNewTitle")}
                    </h1>
                    <p className="text-sm text-on-surface-variant">
                      {emailHint ? (
                        t.rich("codeSentTo", {
                          email: emailHint,
                          b: (chunks) => <strong className="text-deep-navy break-all">{chunks}</strong>,
                        })
                      ) : (
                        t("codeFromEmail")
                      )}
                    </p>
                  </div>

                  <form className="flex flex-col gap-5" onSubmit={handleResetPassword}>
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-3">
                        {tc("verificationCode")}
                      </label>
                      <OtpInput
                        value={otp}
                        onChange={(v) => { setOtp(v); if (error) setError(""); }}
                        disabled={loading}
                        error={!!error && otp.length < 6}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                        {t("newPassword")}
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? "text" : "password"}
                          required
                          minLength={8}
                          value={newPassword}
                          onChange={(e) => { setNewPassword(e.target.value); setError(""); }}
                          placeholder="••••••••"
                          className="block w-full h-12 px-4 pr-12 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-outline hover:text-deep-navy transition-colors duration-150 p-0.5"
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
                          minLength={8}
                          value={confirmPassword}
                          onChange={(e) => { setConfirmPassword(e.target.value); setError(""); }}
                          placeholder="••••••••"
                          className="block w-full h-12 px-4 pr-12 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirm((v) => !v)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-outline hover:text-deep-navy transition-colors duration-150 p-0.5"
                          aria-label={showConfirm ? tc("hidePassword") : tc("showPassword")}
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
                      {loading ? t("saving") : t("setNewSubmit")}
                    </button>
                  </form>
                </div>
              </div>

              <p className="text-center text-xs text-on-surface-variant mt-5">
                {t("remembered")}{" "}
                <Link href={loginPath} className="underline cursor-pointer hover:text-deep-navy transition-colors duration-150">
                  {t("signIn")}
                </Link>
              </p>
            </motion.div>
          ) : (
            <motion.div
              key="reset-done"
              initial={{ opacity: 0, y: 20, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.45, ease: EASE }}
              className="w-full max-w-[440px]"
            >
              <div className="bg-surface-container-lowest border-2 border-deep-navy rounded-2xl overflow-hidden">
                <div className="h-1 bg-primary-container w-full" />
                <div className="px-8 py-10 text-center space-y-6">
                  <motion.div
                    initial={{ scale: 0.5, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ delay: 0.1, duration: 0.4, ease: EASE }}
                    className="flex justify-center"
                  >
                    <div className="w-14 h-14 bg-primary-container/20 border-2 border-primary rounded-full flex items-center justify-center">
                      <CheckCircle className="w-7 h-7 text-primary" />
                    </div>
                  </motion.div>
                  <div className="space-y-2">
                    <h2 className="text-[2rem] font-bold leading-tight tracking-tight text-deep-navy">
                      {t("updatedTitle")}
                    </h2>
                    <p className="text-sm text-on-surface-variant">
                      {t("updatedHint")}
                    </p>
                  </div>
                  <Link
                    href={loginPath}
                    className="flex items-center justify-center w-full h-12 bg-primary-container text-deep-navy text-sm font-bold rounded-xl border-2 border-transparent hover:border-deep-navy active:scale-[0.97] transition-all duration-150"
                  >
                    {tc("goToSignIn")}
                  </Link>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <Footer />
    </div>
  );
}

function RequestResetCard({ loginPath }: { loginPath: string }) {
  const t = useTranslations("auth.forgotPassword");
  const tc = useTranslations("auth.common");
  // Codes from the backend get our wording; anything else is shown as received.
  const authError = (msg: string | undefined) => (msg ? translateOr(t, `errors.${msg}`, msg) : null);
  const [email, setEmail] = useState("");
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleRequestReset(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await apiRequest<{ success: boolean; token: string }>(
        "/api/users/send-reset-password-email",
        { method: "POST", body: { email } }, // i18n-ignore HTTP method
      );
      if (!res?.token) throw new Error("MISSING_TOKEN"); // i18n-ignore internal error code
      setIssuedToken(res.token);
    } catch (err: unknown) {
      const e = err as { message?: string };
      setError(authError(e?.message) ?? t("fallbackError"));
    } finally {
      setLoading(false);
    }
  }

  if (issuedToken) return <ResetPasswordCard resetToken={issuedToken} emailHint={email} loginPath={loginPath} />;

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="border-b-2 border-deep-navy bg-surface-container-lowest shrink-0">
        <div className="max-w-[1280px] mx-auto px-6 sm:px-10 h-16 flex items-center justify-between">
          <Link href="/" className="text-xl font-bold tracking-tighter text-deep-navy">
            {/* i18n-ignore store name */}
            ShopIn
          </Link>
          <div className="flex items-center gap-5">
            <LanguageSwitcher />
            <Link
              href={loginPath}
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
          <motion.div
            key="form"
            initial={{ opacity: 0, y: 20, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.97 }}
            transition={{ duration: 0.45, ease: EASE }}
            className="w-full max-w-[440px]"
          >
            <div className="bg-surface-container-lowest border-2 border-deep-navy rounded-2xl overflow-hidden">
              <div className="h-1 bg-primary-container w-full" />
              <div className="px-8 py-10">
                <div className="mb-8">
                  <div className="w-12 h-12 bg-primary-container/20 border-2 border-primary-container rounded-2xl flex items-center justify-center mb-5">
                    <ShieldCheck className="w-5 h-5 text-primary" />
                  </div>
                  <p className="text-label-caps text-primary mb-2">{t("recoveryEyebrow")}</p>
                  <h1 className="text-[2rem] font-bold leading-tight tracking-tight text-deep-navy mb-2">
                    {t("title")}
                  </h1>
                  <p className="text-sm text-on-surface-variant">
                    {t("intro")}
                  </p>
                </div>

                <form className="flex flex-col gap-5" onSubmit={handleRequestReset}>
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                        {tc("emailLabel")}
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => { setEmail(e.target.value); setError(""); }}
                        placeholder="your@email.com" // i18n-ignore example email
                        className="block w-full h-12 px-4 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                      />
                    </div>

                    {error && (
                      <p className="text-xs font-medium text-error -mt-2">{error}</p>
                    )}

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full h-12 bg-primary-container text-deep-navy text-sm font-bold rounded-xl border-2 border-transparent hover:border-deep-navy active:scale-[0.97] transition-all duration-150 mt-1 disabled:opacity-60"
                    >
                      {loading ? t("sending") : t("sendReset")}
                    </button>
                  </form>

                  <p className="text-center text-sm text-on-surface-variant mt-6">
                    {t("knowPassword")}{" "}
                    <Link
                      href={loginPath}
                      className="font-bold text-deep-navy hover:text-primary transition-colors duration-150 underline underline-offset-4"
                    >
                      {t("signIn")}
                    </Link>
                  </p>
                </div>
              </div>

              <p className="text-center text-xs text-on-surface-variant mt-5">
                {t("needHelp")}{" "}
                <span className="underline cursor-pointer hover:text-deep-navy transition-colors duration-150">
                  {t("contactSupport")}
                </span>
              </p>
            </motion.div>
        </AnimatePresence>
      </main>

      <Footer />
    </div>
  );
}

function ForgotPasswordPageInner() {
  const searchParams = useSearchParams();
  const resetToken = searchParams.get("token");

  const loginPath = loginPathAfterReset(searchParams.get("portal"));

  if (resetToken) return <ResetPasswordCard resetToken={resetToken} loginPath={loginPath} />;
  return <RequestResetCard loginPath={loginPath} />;
}

export default function ForgotPasswordPage() {
  return (
    <Suspense>
      <ForgotPasswordPageInner />
    </Suspense>
  );
}
