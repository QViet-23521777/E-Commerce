"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { Radio } from "lucide-react";
import { createLive, myLives, type LiveSession } from "@/lib/live";
import { studioErrorText, studioFailure, type StudioFailure } from "@/lib/liveStudio";
import { translateOr } from "@/lib/i18nKeys";
import { fetchMyProfile } from "@/lib/user";

export default function ShopLivePage() {
  const t = useTranslations("shop.studio");
  const tCommon = useTranslations("common");
  const [lives, setLives] = useState<LiveSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [shopName, setShopName] = useState("");
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<StudioFailure | null>(null);

  useEffect(() => {
    let alive = true;
    myLives()
      .then((l) => alive && setLives(l))
      .catch((e) => alive && setError(studioFailure(e, "loadFailed")))
      .finally(() => alive && setLoading(false));
    fetchMyProfile()
      .then((p) => alive && setShopName(p.name ?? ""))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const name = title.trim();
    if (!name || creating) return;
    setCreating(true);
    setError(null);
    try {
      // sellerName is the shop's display name; the server falls back to "Shop".
      const s = await createLive(name, shopName.trim());
      setLives((l) => [s, ...l]);
      setTitle("");
    } catch (err) {
      setError(studioFailure(err as { status?: number; message?: string }, "createFailed"));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[900px] p-6 lg:p-8">
      <h1 className="mb-6 flex items-center gap-2 text-2xl font-bold text-deep-navy">
        <Radio className="h-6 w-6" /> {t("listTitle")}
      </h1>

      <form onSubmit={create} className="mb-8 flex gap-2">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          placeholder={t("titlePlaceholder")}
          className="h-11 min-w-0 flex-1 rounded-xl border-2 border-deep-navy/20 bg-white px-4 text-sm outline-none focus:border-primary-container"
        />
        <button
          type="submit"
          disabled={!title.trim() || creating}
          className="h-11 rounded-xl bg-deep-navy px-5 text-sm font-bold text-white disabled:opacity-40"
        >
          {t("create")}
        </button>
      </form>
      {error && <p className="mb-4 text-sm text-red-600">{studioErrorText(error, (k) => translateOr(t, k, k))}</p>}

      {loading ? (
        <p className="text-on-surface-variant">{tCommon("loading")}</p>
      ) : lives.length === 0 ? (
        <p className="text-on-surface-variant">{t("empty")}</p>
      ) : (
        <ul className="space-y-3">
          {lives.map((s) => (
            <li key={s.id}>
              <Link
                href={`/shop/live/${s.id}`}
                className="flex items-center justify-between rounded-xl border-2 border-deep-navy bg-white p-4 hover:bg-surface-container"
              >
                <span className="font-semibold text-on-surface">{s.title}</span>
                <span className={`text-xs font-bold ${s.status === "live" ? "text-red-600" : "text-on-surface-variant"}`}>
                  {translateOr(t, `status.${s.status}`, s.status)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
