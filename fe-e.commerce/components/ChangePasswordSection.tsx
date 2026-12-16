"use client";

import { Check, Eye, EyeOff, ShieldCheck, X } from "lucide-react";
import { useState } from "react";
import { apiRequest } from "@/lib/api";
import { getAccessToken, saveTokens } from "@/lib/auth";

const ERROR_TEXT: Record<string, string> = {
  OLD_PASSWORD_INCORRECT: "Your current password is not correct.",
  PASSWORD_SAME_AS_OLD: "Choose a password different from your current one.",
};

function PasswordField({
  label,
  value,
  onChange,
  visible,
  onToggleVisible,
  autoComplete,
  invalid,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  visible: boolean;
  onToggleVisible: () => void;
  autoComplete?: string;
  invalid?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div>
      <label className="block text-[10px] font-bold uppercase tracking-[0.12em] text-on-surface-variant mb-2.5">
        {label}
      </label>
      <div className="relative">
        <input
          type={visible ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          className={`w-full h-11 pl-0 pr-10 bg-transparent border-b-2 text-sm font-medium text-deep-navy placeholder:text-outline outline-none transition-colors duration-200 rounded-none ${
            invalid ? "border-error" : "border-deep-navy/20 focus:border-primary-container"
          }`}
        />
        <button
          type="button"
          tabIndex={-1}
          onClick={onToggleVisible}
          aria-label={visible ? "Hide password" : "Show password"}
          className="absolute right-0 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-outline hover:text-deep-navy transition-colors"
        >
          {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
      {children}
    </div>
  );
}

/** Change the password of whoever is signed in here: a buyer, a seller or an admin. */
export default function ChangePasswordSection() {
  const [cpCurrent, setCpCurrent] = useState("");
  const [cpNew, setCpNew] = useState("");
  const [cpConfirm, setCpConfirm] = useState("");
  const [cpLogoutOthers, setCpLogoutOthers] = useState(true);
  const [cpError, setCpError] = useState("");
  const [cpSuccess, setCpSuccess] = useState("");
  const [cpLoading, setCpLoading] = useState(false);
  const [show, setShow] = useState({ current: false, next: false, confirm: false });

  const longEnough = cpNew.length >= 8;
  const matches = cpConfirm.length > 0 && cpNew === cpConfirm;
  const mismatch = cpConfirm.length > 0 && !matches;
  const canSubmit = cpCurrent.length > 0 && longEnough && matches && !cpLoading;

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setCpError("");
    setCpSuccess("");
    if (cpNew !== cpConfirm) {
      setCpError("New passwords do not match");
      return;
    }
    setCpLoading(true);
    try {
      const res = await apiRequest<{ tokens?: { accessToken: string; refreshToken: string } }>(
        "/api/users/change-password",
        {
          method: "POST",
          body: {
            token: getAccessToken(),
            oldPassword: cpCurrent,
            newPassword: cpNew,
            logoutOtherDevices: cpLogoutOthers,
          },
        },
      );
      // Other devices are out; this one goes on with its new pair.
      if (res.tokens) saveTokens(res.tokens.accessToken, res.tokens.refreshToken);
      setCpSuccess(
        res.tokens
          ? "Password changed. Other devices will have to sign in again."
          : "Password changed successfully.",
      );
      setCpCurrent("");
      setCpNew("");
      setCpConfirm("");
      setShow({ current: false, next: false, confirm: false });
    } catch (err: unknown) {
      const e = err as { message?: string };
      setCpError(ERROR_TEXT[e?.message ?? ""] ?? e?.message ?? "Failed to change password.");
    } finally {
      setCpLoading(false);
    }
  }

  return (
    <div className="max-w-xl space-y-8">
      {/* Section header */}
      <div className="pb-5 border-b-2 border-deep-navy">
        <div className="flex items-center gap-2.5 mb-1.5">
          <div className="w-5 h-px bg-primary-container flex-shrink-0" />
          <p className="text-label-caps text-primary">Security</p>
        </div>
        <h2 className="text-headline-md text-deep-navy leading-tight">Change Password</h2>
        <p className="text-sm text-on-surface-variant mt-1">
          Choose a strong password you don&apos;t reuse on other sites.
        </p>
      </div>

      <form className="space-y-7" onSubmit={handleChangePassword}>
        <PasswordField
          label="Current Password"
          value={cpCurrent}
          onChange={(v) => { setCpCurrent(v); setCpError(""); setCpSuccess(""); }}
          visible={show.current}
          onToggleVisible={() => setShow((s) => ({ ...s, current: !s.current }))}
          autoComplete="current-password"
        />

        <PasswordField
          label="New Password"
          value={cpNew}
          onChange={(v) => { setCpNew(v); setCpError(""); setCpSuccess(""); }}
          visible={show.next}
          onToggleVisible={() => setShow((s) => ({ ...s, next: !s.next }))}
          autoComplete="new-password"
        >
          <div className="flex items-center gap-1.5 mt-2.5">
            <span
              className={`w-1.5 h-1.5 rounded-full transition-colors ${
                longEnough ? "bg-primary" : "bg-outline-variant"
              }`}
            />
            <span
              className={`text-[11px] font-medium transition-colors ${
                longEnough ? "text-primary" : "text-on-surface-variant"
              }`}
            >
              At least 8 characters
            </span>
          </div>
        </PasswordField>

        <PasswordField
          label="Confirm New Password"
          value={cpConfirm}
          onChange={(v) => { setCpConfirm(v); setCpError(""); setCpSuccess(""); }}
          visible={show.confirm}
          onToggleVisible={() => setShow((s) => ({ ...s, confirm: !s.confirm }))}
          autoComplete="new-password"
          invalid={mismatch}
        >
          {cpConfirm.length > 0 && (
            <div className="flex items-center gap-1.5 mt-2.5">
              {matches ? (
                <>
                  <Check className="w-3 h-3 text-primary" />
                  <span className="text-[11px] font-medium text-primary">Passwords match</span>
                </>
              ) : (
                <>
                  <X className="w-3 h-3 text-error" />
                  <span className="text-[11px] font-medium text-error">Passwords don&apos;t match yet</span>
                </>
              )}
            </div>
          )}
        </PasswordField>

        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={cpLogoutOthers}
            onChange={(e) => setCpLogoutOthers(e.target.checked)}
            className="w-4 h-4 mt-0.5 accent-deep-navy"
          />
          <span className="text-sm text-deep-navy">
            Sign out of other devices
            <span className="block text-xs text-on-surface-variant mt-0.5">
              Choose this if someone else may know your password. It can take up to a day to reach every device.
            </span>
          </span>
        </label>

        {cpError && (
          <div className="flex items-start gap-2 px-3.5 py-2.5 bg-error-container/40 border border-error/30 rounded-xl">
            <X className="w-3.5 h-3.5 text-error mt-0.5 shrink-0" />
            <p className="text-xs font-medium text-on-error-container">{cpError}</p>
          </div>
        )}
        {cpSuccess && (
          <div className="flex items-start gap-2 px-3.5 py-2.5 bg-primary-container/15 border border-primary-container/50 rounded-xl">
            <ShieldCheck className="w-3.5 h-3.5 text-primary mt-0.5 shrink-0" />
            <p className="text-xs font-medium text-primary">{cpSuccess}</p>
          </div>
        )}

        <div className="flex items-center gap-3 pt-2 border-t border-deep-navy/10">
          <button
            type="submit"
            disabled={!canSubmit}
            className="h-11 px-8 bg-primary-container text-deep-navy text-label-caps font-bold rounded-xl border-2 border-transparent hover:border-deep-navy transition-colors duration-150 active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-transparent"
          >
            {cpLoading ? "Saving…" : "Update Password"}
          </button>
        </div>
      </form>
    </div>
  );
}
