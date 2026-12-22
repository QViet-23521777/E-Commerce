"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Radio } from "lucide-react";
import { useTranslations } from "next-intl";
import { listLive, viewersCount, type LiveSession } from "@/lib/live";

export default function LiveListPage() {
  const t = useTranslations("live");
  const [sessions, setSessions] = useState<LiveSession[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    listLive()
      .then((l) => !cancelled && setSessions(l))
      .catch(() => !cancelled && setSessions([]));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="mx-auto min-h-[60vh] max-w-[1280px] px-6 py-10">
      <h1 className="mb-6 text-2xl font-extrabold text-deep-navy">{t("title")}</h1>
      {sessions === null ? null : sessions.length === 0 ? (
        <p className="text-on-surface-variant">{t("empty")}</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {sessions.map((s) => (
            <Link
              key={s.id}
              href={`/live/${encodeURIComponent(s.id)}`}
              className="rounded-xl border-2 border-deep-navy bg-white p-4 transition-transform hover:-translate-y-0.5"
            >
              <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">
                <Radio className="h-3 w-3" /> {t("badge")}
              </span>
              <p className="mt-2 font-bold text-on-surface">{s.title}</p>
              <p className="text-sm text-on-surface-variant">{s.sellerName}</p>
              <p className="mt-1 text-sm text-on-surface-variant">{t("watching", { count: viewersCount(s.viewers) })}</p>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
