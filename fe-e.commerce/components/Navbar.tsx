"use client";

import { Search, User, ShoppingBag, Menu, X, Package, LogOut, Snowflake } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { usePathname, useRouter } from "next/navigation";
import { useState, useMemo, useSyncExternalStore, type FormEvent } from "react";
import { getUser, getAccessToken, clearTokens, subscribeAuth } from "@/lib/auth";
import { apiRequest } from "@/lib/api";
import { useCart, cartCount, clearLocalCart } from "@/lib/cart";

const NAV_LINKS: { labelKey: "live"; href: string }[] = [{ labelKey: "live", href: "/live" }];

// The signed-in user is read from localStorage as an external store instead
// of setState-in-effect. subscribeAuth fires on login, silent token refresh
// and logout (saveTokens/clearTokens emit it) and on other tabs' changes.
// The server snapshot is null, matching the first client render, so there is
// no hydration mismatch.

export default function Navbar() {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  // Snapshot the raw token string (stable between reads) and decode it only
  // when it changes; getUser() itself returns a fresh object every call.
  const token = useSyncExternalStore(subscribeAuth, getAccessToken, () => null);
  const user = useMemo(() => (token ? getUser() : null), [token]);
  const cartItems = useCart();
  const count = cartCount(cartItems);

  async function handleLogout() {
    try { await apiRequest("/api/users/logout", { method: "POST" }); } catch {} // i18n-ignore HTTP method
    clearTokens();
    clearLocalCart();
    router.push("/");
  }

  // Full page load on purpose: /search reads ?q= only when it mounts, so a
  // router.push from /search itself would not run the new query.
  function handleSearch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = String(new FormData(e.currentTarget).get("q") ?? "").trim().replace(/\s+/g, " ");
    window.location.href = `/search?q=${encodeURIComponent(q)}`;
  }

  return (
    <header className="sticky top-0 z-50 bg-white border-b-2 border-deep-navy">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-10 h-20 flex items-center justify-between">
        {/* Logo + Nav */}
        <div className="flex items-center gap-12">
          <Link
            href="/"
            aria-label={t("homeLabel")}
            className="group flex items-center gap-2.5 select-none"
          >
            <span className="grid place-items-center w-9 h-9 rounded-lg bg-deep-navy border-2 border-deep-navy transition-colors duration-150 group-hover:bg-primary-container">
              <Snowflake
                className="w-5 h-5 text-primary-container transition-colors duration-150 group-hover:text-deep-navy"
                strokeWidth={2.5}
              />
            </span>
            <span className="text-xl font-extrabold tracking-tight text-deep-navy leading-none">
              {/* i18n-ignore store name */}
              ShopIn
            </span>
          </Link>
          <nav className="hidden lg:flex items-center gap-8">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`text-sm font-medium transition-colors duration-150 ${
                  pathname === item.href
                    ? "text-deep-navy font-bold border-b-2 border-primary-container pb-0.5"
                    : "text-on-surface-variant hover:text-deep-navy"
                }`}
              >
                {t(item.labelKey)}
              </Link>
            ))}
          </nav>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2 sm:gap-4">
          <LanguageSwitcher />
          <form role="search" onSubmit={handleSearch} className="hidden md:flex items-center h-10 px-4 border border-deep-navy rounded-xl bg-white gap-2">
            <button type="submit" aria-label={t("search")} title={t("search")} className="shrink-0 text-outline hover:text-deep-navy transition-colors">
              <Search className="w-4 h-4" />
            </button>
            <input
              type="text"
              name="q"
              maxLength={100}
              autoComplete="off"
              aria-label={t("searchPlaceholder")}
              placeholder={t("searchPlaceholder")}
              className="bg-transparent border-none focus:shadow-none text-sm w-36 xl:w-60 placeholder:text-outline"
            />
          </form>

          {user ? (
            <div className="relative group">
              <button
                className="p-2 rounded-full hover:bg-ice-blue transition-colors flex items-center gap-1.5"
                title={user.email}
              >
                <User className="w-5 h-5 text-deep-navy" />
                <span className="hidden md:block text-xs font-bold text-deep-navy max-w-[80px] truncate">
                  {user.name ?? user.email.split("@")[0]}
                </span>
              </button>
              {/* p-1 + rounded-lg items: the hover highlight sits inside the
                  rounded frame instead of squaring off its corners. */}
              <div className="absolute right-0 top-full mt-1 bg-white border-2 border-deep-navy rounded-xl shadow-sm p-1 w-44 overflow-hidden hidden group-focus-within:block group-hover:block z-50">
                <Link
                  href="/profile"
                  className="block px-3 py-2 rounded-lg text-sm font-medium text-deep-navy hover:bg-surface-container transition-colors"
                >
                  {t("profile")}
                </Link>
                <button
                  onClick={handleLogout}
                  className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-red-600 hover:bg-surface-container transition-colors flex items-center gap-2"
                >
                  <LogOut className="w-4 h-4" /> {t("signOut")}
                </button>
              </div>
            </div>
          ) : (
            <Link
              href="/login"
              className="p-2 rounded-full hover:bg-ice-blue transition-colors"
              title={t("signIn")}
            >
              <User className="w-5 h-5 text-deep-navy" />
            </Link>
          )}

          <Link
            href="/orders"
            className="hidden sm:flex items-center gap-2 border-2 border-deep-navy px-4 py-2 rounded-xl text-label-caps text-deep-navy font-bold hover:bg-surface-container transition-colors duration-150 active:scale-[0.97]"
          >
            <Package className="w-4 h-4" />
            {t("orders")}
          </Link>
          <Link
            href="/cart"
            aria-label={t("cart")}
            className="relative flex items-center gap-2 bg-primary-container px-3 sm:px-5 py-2.5 rounded-xl border-2 border-transparent hover:border-deep-navy transition-colors text-label-caps text-deep-navy font-bold active:scale-[0.97]"
          >
            <ShoppingBag className="w-4 h-4" />
            <span className="hidden sm:inline">{t("cart")}</span>
            {count > 0 && (
              <span className="absolute -top-2 -right-2 min-w-5 h-5 px-1 flex items-center justify-center bg-deep-navy text-primary-container text-[10px] font-bold rounded-full">
                {count}
              </span>
            )}
          </Link>

          {/* Mobile menu toggle */}
          <button
            className="lg:hidden p-2"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={t("toggleMenu")}
          >
            {menuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile dropdown */}
      {menuOpen && (
        <div className="lg:hidden border-t-2 border-deep-navy bg-white px-6 py-6 space-y-4">
          {NAV_LINKS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMenuOpen(false)}
              className="block text-base font-medium text-deep-navy"
            >
              {t(item.labelKey)}
            </Link>
          ))}
          {user && (
            <button
              onClick={handleLogout}
              className="block w-full text-left text-base font-medium text-red-600"
            >
              {t("signOut")}
            </button>
          )}
          <form role="search" onSubmit={handleSearch} className="flex items-center h-10 px-4 border border-deep-navy rounded-xl bg-white gap-2 mt-4">
            <button type="submit" aria-label={t("search")} title={t("search")} className="shrink-0 text-outline hover:text-deep-navy transition-colors">
              <Search className="w-4 h-4" />
            </button>
            <input
              type="text"
              name="q"
              maxLength={100}
              autoComplete="off"
              aria-label={t("searchPlaceholder")}
              placeholder={t("searchPlaceholder")}
              className="bg-transparent border-none focus:shadow-none text-sm w-full placeholder:text-outline"
            />
          </form>
        </div>
      )}
    </header>
  );
}
