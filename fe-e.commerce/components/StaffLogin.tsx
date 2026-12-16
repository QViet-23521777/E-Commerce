"use client";

import { useState } from "react";
import Link from "next/link";
import { Eye, EyeOff } from "lucide-react";
import { PORTAL_ACCENT, PORTAL_NAME, PortalEyebrow } from "@/components/StaffHeader";
import { apiRequest } from "@/lib/api";
import { saveTokens, type StaffPortal } from "@/lib/auth";

const INPUT =
  "block w-full h-12 px-4 border-2 border-deep-navy/30 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150";
const LABEL = "block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2";

const ERROR_TEXT: Record<string, string> = {
  INVALID_CREDENTIALS: "Email hoặc mật khẩu không đúng.",
  WRONG_PORTAL: "Tài khoản này không thuộc cổng này.",
  ACCOUNT_DISABLED: "Tài khoản đã bị khoá. Hãy liên hệ admin.",
};

function loginError(e: unknown): string {
  const { status, message } = (e ?? {}) as { status?: number; message?: string };
  if (message && ERROR_TEXT[message]) return ERROR_TEXT[message];
  if (status === 429) return "Đăng nhập sai quá nhiều lần. Hãy thử lại sau ít phút.";
  return "Không đăng nhập được. Hãy thử lại.";
}

/** Sign-in for hub workers and shippers: email and password, no OTP step. */
export default function StaffLogin({ portal }: { portal: StaffPortal }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const { tokens } = await apiRequest<{ tokens: { accessToken: string; refreshToken: string } }>(
        `/api/${portal}/login`,
        { method: "POST", body: { email, password } },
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
          <PortalEyebrow portal={portal}>{PORTAL_NAME[portal]}</PortalEyebrow>
          <h1 className="text-[2rem] font-bold leading-tight tracking-tight text-deep-navy mb-2">Đăng nhập</h1>
          <p className="text-sm text-on-surface-variant mb-8">Dùng tài khoản nhân sự do admin cấp.</p>

          <form className="flex flex-col gap-5" onSubmit={submit}>
            <div>
              <label htmlFor="staff-email" className={LABEL}>
                Email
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
                  Mật khẩu
                </label>
                <Link
                  href={`/forgot-password?portal=${portal}`}
                  className={`text-xs font-semibold hover:underline underline-offset-2 mb-2 ${PORTAL_ACCENT[portal].text}`}
                >
                  Quên mật khẩu?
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
                  aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-outline hover:text-deep-navy p-0.5"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            {error && (
              <p role="alert" className="text-xs font-medium text-error -mt-2">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full h-12 bg-primary-container text-deep-navy text-sm font-bold rounded-xl border-2 border-transparent hover:border-deep-navy active:scale-[0.97] transition-all duration-150 mt-1 disabled:opacity-60"
            >
              {loading ? "Đang đăng nhập…" : "Đăng nhập"}
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}
