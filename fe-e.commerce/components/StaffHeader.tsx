"use client";

import { useState, useSyncExternalStore } from "react";
import { LogOut } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { clearTokens, getUser, subscribeAuth, type StaffPortal } from "@/lib/auth";

export const PORTAL_NAME: Record<StaffPortal, string> = { hub: "Cổng kho", shipper: "Cổng shipper" };

/** Top bar of a staff portal: which portal, who is signed in, and the way out. */
export default function StaffHeader({ portal }: { portal: StaffPortal }) {
  const email = useSyncExternalStore(
    subscribeAuth,
    () => getUser()?.email ?? "",
    () => "",
  );
  const [leaving, setLeaving] = useState(false);

  async function logout() {
    setLeaving(true);
    // Sign out on this device even when the server cannot be reached.
    await apiRequest(`/api/${portal}/logout`, { method: "POST", redirectOn401: false }).catch(() => {});
    clearTokens(portal);
    window.location.assign(`/${portal}/login`);
  }

  return (
    <header className="border-b-2 border-deep-navy bg-surface-container-lowest">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-10 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 shrink-0">
          <span className="text-xl font-bold tracking-tighter text-deep-navy">ShopIn</span>
          <span className="text-[10px] font-bold uppercase tracking-widest text-primary bg-primary/5 border border-primary/20 px-2 py-0.5 rounded-full">
            {PORTAL_NAME[portal]}
          </span>
        </div>
        {email && (
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-sm text-on-surface-variant truncate" title={email}>
              {email}
            </span>
            <button
              onClick={logout}
              disabled={leaving}
              aria-label="Đăng xuất"
              className="flex items-center gap-1.5 shrink-0 text-sm font-semibold text-deep-navy hover:text-primary disabled:opacity-50"
            >
              <LogOut className="w-4 h-4" /> <span className="hidden sm:inline">Đăng xuất</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
