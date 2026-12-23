"use client";

import Link from "next/link";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  FolderTree,
  KeyRound,
  MessageSquare,
  Package,
  ShieldCheck,
  Star,
  Truck,
  LogOut,
  ChevronRight,
  X,
  Menu,
} from "lucide-react";
import { useEffect, useState } from "react";
import { isLoggedIn } from "@/lib/auth";
import { fetchModerationProducts } from "@/lib/moderation";
import { fetchFeedback } from "@/lib/support";
import { useTranslations } from "next-intl";
import { motion, AnimatePresence } from "motion/react";

const EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

const NAV = [
  { href: "/admin/dashboard", key: "dashboard", icon: LayoutDashboard },
  { href: "/admin/accounts", key: "accounts", icon: Users },
  { href: "/admin/categories", key: "categories", icon: FolderTree },
  { href: "/admin/feedback", key: "feedback", icon: MessageSquare },
  { href: "/admin/products", key: "products", icon: Package },
  { href: "/admin/tracking", key: "tracking", icon: Truck },
  { href: "/admin/reviews", key: "reviews", icon: Star },
  { href: "/admin/password", key: "password", icon: KeyRound },
] as const;

/** Live counts shown next to a nav item; a missing or zero count shows nothing. */
type Badges = Record<string, number>;

function SidebarContent({ onLinkClick, badges }: { onLinkClick?: () => void; badges: Badges }) {
  const t = useTranslations("admin.nav");
  const pathname = usePathname();
  const router = useRouter();

  function handleLogout() {
    document.cookie = "admin_token=; path=/; max-age=0";
    router.push("/admin/login");
  }

  return (
    <div className="flex flex-col h-full">
      {/* Logo */}
      <div className="px-5 pt-6 pb-5 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-2.5">
          {/* i18n-ignore store name */}
          <span className="text-xl font-bold tracking-tighter text-white">ShopIn</span>
          <span className="text-[9px] font-bold uppercase tracking-widest text-red-400 border border-red-400/40 bg-red-400/10 px-2 py-0.5 rounded-full">
            {t("adminBadge")}
          </span>
        </div>
        <p className="text-[10px] text-white/40 mt-1.5 font-medium">{t("platformAdmin")}</p>
        <div className="mt-3">
          <LanguageSwitcher tone="dark" />
        </div>
      </div>

      {/* Nav */}
      <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || pathname.startsWith(item.href + "/");
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onLinkClick}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 group relative ${
                active
                  ? "bg-primary-container text-deep-navy font-bold"
                  : "text-white/65 hover:text-white hover:bg-white/8"
              }`}
            >
              <Icon
                className={`w-4 h-4 shrink-0 transition-colors ${
                  active ? "text-deep-navy" : "text-white/40 group-hover:text-white/70"
                }`}
              />
              <span className="flex-1">{t(item.key)}</span>
              {(badges[item.href] ?? 0) > 0 && !active && (
                <span className="min-w-4 h-4 px-1 bg-red-400 text-white rounded-full text-[9px] font-bold flex items-center justify-center shrink-0">
                  {badges[item.href] > 99 ? "99+" : badges[item.href]}
                </span>
              )}
              {active && (
                <ChevronRight className="w-3.5 h-3.5 text-deep-navy/60 shrink-0" />
              )}
            </Link>
          );
        })}
      </nav>

      {/* Admin identity + logout */}
      <div className="border-t border-white/10 px-4 py-4 shrink-0">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-8 h-8 bg-red-400/20 border border-red-400/30 rounded-lg flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4 text-red-400" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[13px] font-bold text-white truncate leading-tight">
              {t("adminName")}
            </p>
            {/* i18n-ignore sample email */}
            <p className="text-[10px] text-white/40 mt-0.5">admin@shopin.com</p>
          </div>
        </div>
        <button
          onClick={handleLogout}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-white/40 hover:text-white/80 hover:bg-white/8 transition-all duration-150"
        >
          <LogOut className="w-3.5 h-3.5" />
          {t("signOut")}
        </button>
      </div>
    </div>
  );
}

export default function AdminSidebar() {
  const t = useTranslations("admin.nav");
  const tn = useTranslations("nav");
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  // Open feedback and products awaiting review; re-counted on every page
  // change, so approving the last product clears the badge.
  const [badges, setBadges] = useState<Badges>({});

  useEffect(() => {
    if (!isLoggedIn()) return;
    let alive = true;
    Promise.all([
      fetchFeedback("open").then((f) => f.length).catch(() => 0),
      fetchModerationProducts("pending", 100).then((p) => p.length).catch(() => 0),
    ]).then(([feedback, pending]) => {
      if (alive) setBadges({ "/admin/feedback": feedback, "/admin/products": pending });
    });
    return () => {
      alive = false;
    };
  }, [pathname]);

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-[240px] shrink-0 bg-deep-navy flex-col h-screen sticky top-0 overflow-hidden border-r-2 border-white/5">
        <SidebarContent badges={badges} />
      </aside>

      {/* Mobile top bar */}
      <div className="lg:hidden fixed top-0 left-0 right-0 z-50 h-14 bg-deep-navy border-b border-white/10 flex items-center justify-between px-4 shrink-0">
        <div className="flex items-center gap-2">
          {/* i18n-ignore store name */}
          <span className="text-lg font-bold tracking-tighter text-white">ShopIn</span>
          <span className="text-[9px] font-bold text-red-400 border border-red-400/40 px-1.5 py-0.5 rounded-full">
            {t("adminBadge")}
          </span>
        </div>
        <button
          onClick={() => setMobileOpen((v) => !v)}
          className="p-2 text-white/70 hover:text-white transition-colors"
          aria-label={tn("toggleMenu")}
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Mobile drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="lg:hidden fixed inset-0 z-40 bg-black/50"
              onClick={() => setMobileOpen(false)}
            />
            <motion.aside
              initial={{ x: -260 }}
              animate={{ x: 0 }}
              exit={{ x: -260 }}
              transition={{ duration: 0.3, ease: EASE }}
              className="lg:hidden fixed top-0 left-0 z-50 w-[260px] h-full bg-deep-navy"
            >
              <SidebarContent badges={badges} onLinkClick={() => setMobileOpen(false)} />
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
