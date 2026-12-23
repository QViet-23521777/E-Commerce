"use client";

import { useState, useSyncExternalStore } from "react";
import { LogOut } from "lucide-react";
import { useTranslations } from "next-intl";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { apiRequest } from "@/lib/api";
import { clearTokens, getUser, subscribeAuth, type StaffPortal } from "@/lib/auth";

/** Message key (staff.*) of each portal's name; translated where it is shown. */
export const PORTAL_NAME_KEY = { hub: "portal.hub", shipper: "portal.shipper" } as const satisfies Record<StaffPortal, string>;

/** Each staff portal's own accent, kept apart from admin red and buyer/seller cyan. */
export const PORTAL_ACCENT: Record<StaffPortal, { badge: string; text: string; bar: string }> = {
  hub: {
    badge: "text-violet-300 border-violet-300/40 bg-violet-300/10",
    text: "text-violet-700",
    bar: "bg-violet-500",
  },
  shipper: {
    badge: "text-orange-400 border-orange-400/40 bg-orange-400/10",
    text: "text-orange-700",
    bar: "bg-orange-500",
  },
};

/** Small heading above a page title, in the portal's accent. */
export function PortalEyebrow({ portal, children }: { portal: StaffPortal; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 mb-1">
      <div className={`h-px w-5 ${PORTAL_ACCENT[portal].bar}`} />
      <p className={`text-label-caps ${PORTAL_ACCENT[portal].text}`}>{children}</p>
    </div>
  );
}

/** Top bar of a staff portal: which portal, who is signed in, and the way out. */
export default function StaffHeader({ portal }: { portal: StaffPortal }) {
  const email = useSyncExternalStore(
    subscribeAuth,
    () => getUser()?.email ?? "",
    () => "",
  );
  const t = useTranslations("staff");
  const [leaving, setLeaving] = useState(false);

  async function logout() {
    setLeaving(true);
    // Sign out on this device even when the server cannot be reached.
    await apiRequest(`/api/${portal}/logout`, { method: "POST", redirectOn401: false }).catch(() => {}); // i18n-ignore HTTP method
    clearTokens(portal);
    window.location.assign(`/${portal}/login`);
  }

  return (
    <header className="bg-deep-navy">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-10 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 shrink-0">
          {/* i18n-ignore store name */}
          <span className="text-xl font-bold tracking-tighter text-white">ShopIn</span>
          <span
            className={`text-[10px] font-bold uppercase tracking-widest border px-2 py-0.5 rounded-full ${PORTAL_ACCENT[portal].badge}`}
          >
            {t(PORTAL_NAME_KEY[portal])}
          </span>
        </div>
        <div className="flex items-center gap-4 min-w-0">
          <LanguageSwitcher tone="dark" />
          {email && (
            <div className="flex items-center gap-3 min-w-0">
              <span className="text-sm text-white/65 truncate" title={email}>
                {email}
              </span>
              <button
                onClick={logout}
                disabled={leaving}
                aria-label={t("header.logout")}
                className="flex items-center gap-1.5 shrink-0 text-sm font-semibold text-white/80 hover:text-white disabled:opacity-50"
              >
                <LogOut className="w-4 h-4" /> <span className="hidden sm:inline">{t("header.logout")}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
