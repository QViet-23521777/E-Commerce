"use client";

import Link from "next/link";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Package,
  ShoppingBag,
  BarChart3,
  Ticket,
  Store,
  MessageCircle,
  LogOut,
  ChevronRight,
  Star,
  X,
  Menu,
  Radio,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { isLoggedIn } from "@/lib/auth";
import { fetchSellerOrders } from "@/lib/orders";
import { toConfirmCount, type OrderNewPush } from "@/lib/newOrders";
import { shortOrderId } from "@/lib/orderCode";
import { useSocketConnected, useSocketEvent } from "@/lib/socket";
import { motion, AnimatePresence } from "motion/react";
import { useFormat } from "@/lib/useFormat";

const EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

const NAV = [
  { href: "/shop/dashboard", key: "dashboard", icon: LayoutDashboard },
  { href: "/shop/products", key: "products", icon: Package },
  { href: "/shop/orders", key: "orders", icon: ShoppingBag },
  { href: "/shop/reviews", key: "reviews", icon: Star },
  { href: "/shop/messages", key: "messages", icon: MessageCircle },
  { href: "/shop/finance", key: "finance", icon: BarChart3 },
  { href: "/shop/vouchers", key: "vouchers", icon: Ticket },
  { href: "/shop/live", key: "livestream", icon: Radio },
  { href: "/shop/profile", key: "profile", icon: Store },
] as const;

function SidebarContent({ onLinkClick, orderBadge }: { onLinkClick?: () => void; orderBadge: number }) {
  const t = useTranslations("shop.nav");
  const pathname = usePathname();
  const router = useRouter();

  function handleLogout() {
    document.cookie = "shop_token=; path=/; max-age=0";
    router.push("/shop/login");
  }

  return (
    <div className="flex flex-col h-full">
      {/* Logo */}
      <div className="px-5 pt-6 pb-5 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-2.5">
          {/* i18n-ignore store name */}
          <span className="text-xl font-bold tracking-tighter text-white">ShopIn</span>
          <span className="text-[9px] font-bold uppercase tracking-widest text-primary-container border border-primary-container/40 bg-primary-container/10 px-2 py-0.5 rounded-full">
            {t("sellerBadge")}
          </span>
        </div>
        <p className="text-[10px] text-white/40 mt-1.5 font-medium">{t("sellerHub")}</p>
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
              {item.href === "/shop/orders" && orderBadge > 0 && !active && (
                <span
                  title={t("toConfirm")}
                  className="min-w-4 h-4 px-1 bg-primary-container text-deep-navy rounded-full text-[9px] font-bold flex items-center justify-center shrink-0"
                >
                  {orderBadge > 99 ? "99+" : orderBadge}
                </span>
              )}
              {active && (
                <ChevronRight className="w-3.5 h-3.5 text-deep-navy/60 shrink-0" />
              )}
            </Link>
          );
        })}
      </nav>

      {/* Shop info + logout */}
      <div className="border-t border-white/10 px-4 py-4 shrink-0">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-8 h-8 bg-primary-container rounded-lg flex items-center justify-center text-[11px] font-bold text-deep-navy shrink-0">
            {/* i18n-ignore placeholder shop initials, user content */}
            NL
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[13px] font-bold text-white truncate leading-tight">
              {/* i18n-ignore placeholder shop name, user content */}
              Nordic Living Co.
            </p>
            <div className="flex items-center gap-1 mt-0.5">
              <Star className="w-2.5 h-2.5 text-primary-container fill-primary-container shrink-0" />
              <span className="text-[10px] text-white/50">{t("verifiedSeller", { rating: "4.9" })}</span>
            </div>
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

export default function ShopSidebar() {
  const t = useTranslations("shop.nav");
  const tn = useTranslations("nav");
  const tCommon = useTranslations("common");
  const fmt = useFormat();
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  // Orders waiting for confirmation; refreshed on every page change, on
  // (re)connect, and the moment a buyer pays for one of this shop's orders.
  const [orderBadge, setOrderBadge] = useState(0);
  const [notice, setNotice] = useState<OrderNewPush | null>(null);

  const refreshBadge = useCallback(() => {
    if (!isLoggedIn()) return;
    fetchSellerOrders()
      .then((orders) => setOrderBadge(toConfirmCount(orders)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshBadge();
  }, [pathname, refreshBadge]);
  useSocketConnected(refreshBadge);
  useSocketEvent<OrderNewPush>("order:new", (p) => {
    setNotice(p);
    refreshBadge();
  });

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(t);
  }, [notice]);

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-[240px] shrink-0 bg-deep-navy flex-col h-screen sticky top-0 overflow-hidden border-r-2 border-white/5">
        <SidebarContent orderBadge={orderBadge} />
      </aside>

      {/* Mobile top bar */}
      <div className="lg:hidden fixed top-0 left-0 right-0 z-50 h-14 bg-deep-navy border-b border-white/10 flex items-center justify-between px-4 shrink-0">
        <div className="flex items-center gap-2">
          {/* i18n-ignore store name */}
          <span className="text-lg font-bold tracking-tighter text-white">ShopIn</span>
          <span className="text-[9px] font-bold text-primary-container border border-primary-container/40 px-1.5 py-0.5 rounded-full">
            {t("sellerBadge")}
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
              <SidebarContent orderBadge={orderBadge} onLinkClick={() => setMobileOpen(false)} />
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Live "new order" notice */}
      <AnimatePresence>
        {notice && (
          <motion.div
            key={notice.orderId}
            role="status"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.25, ease: EASE }}
            className="fixed bottom-5 right-5 z-[60] flex items-center gap-3 rounded-xl bg-deep-navy text-white shadow-lg px-4 py-3"
          >
            <ShoppingBag className="w-4 h-4 text-primary-container shrink-0" />
            <span className="text-sm font-semibold">{notice.amount > 0
                ? t("newOrderWithAmount", { ref: shortOrderId(notice.orderId), amount: fmt.price(notice.amount) })
                : t("newOrder", { ref: shortOrderId(notice.orderId) })}</span>
            {pathname !== "/shop/orders" && (
              <Link
                href="/shop/orders"
                onClick={() => setNotice(null)}
                className="text-xs font-bold text-primary-container hover:underline"
              >
                {t("view")}
              </Link>
            )}
            <button
              onClick={() => setNotice(null)}
              aria-label={tCommon("close")}
              className="p-1 text-white/50 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
