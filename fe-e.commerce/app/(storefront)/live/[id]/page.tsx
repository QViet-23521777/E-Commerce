"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import LivePlayer from "@/components/live/LivePlayer";
import LiveChat from "@/components/live/LiveChat";
import PinnedCard from "@/components/live/PinnedCard";
import { useLiveRoom } from "@/components/live/useLiveRoom";
import { useGuestSocketRevival } from "@/components/live/useGuestSocketRevival";
import { getLive, viewerToken, viewersCount, type LiveSession, type LiveToken } from "@/lib/live";
import { addToCart } from "@/lib/cart";
import { getAccessToken, subscribeAuth } from "@/lib/auth";

type Loaded = { id: string; session: LiveSession | null; token: LiveToken | null; attempt: number };

export default function LivePage() {
  const t = useTranslations("live");
  const { id } = useParams<{ id: string }>();
  // Tagged with the id it was fetched for, so a stale result is never shown.
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const session = await getLive(id);
        let token: LiveToken | null = null;
        if (session.status === "live") {
          try {
            token = await viewerToken(id);
          } catch {
            token = null; // e.g. 409 because it just ended
          }
        }
        if (!cancelled) setLoaded({ id, session, token, attempt });
      } catch {
        if (!cancelled) setLoaded({ id, session: null, token: null, attempt });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  if (loaded?.id !== id) return <div className="min-h-[60vh]" />;
  if (!loaded.session) {
    return <p className="p-10 text-on-surface-variant">{t("notFound")}</p>;
  }
  // The reducer keeps no memory of the previous session: remount per id (and per retry, which re-joins).
  return (
    <LiveRoom
      key={`${id}:${loaded.attempt}`}
      session={loaded.session}
      token={loaded.token}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  );
}

function LiveRoom({
  session,
  token,
  onRetry,
}: {
  session: LiveSession;
  token: LiveToken | null;
  onRetry: () => void;
}) {
  const t = useTranslations("live");
  const tCommon = useTranslations("common");
  const router = useRouter();
  useGuestSocketRevival();
  const { state, send, error, clearError } = useLiveRoom(session.id, {
    status: session.status,
    pinned: session.pinnedProduct,
    voucher: session.voucherCode,
    viewers: session.viewers,
  });
  const accessToken = useSyncExternalStore(subscribeAuth, getAccessToken, () => null);
  const ended = state.status === "ended" || session.status === "ended";
  // Not ended and nothing to play: not started yet, or the viewer token could not be issued.
  const notice = ended || token ? null : state.status === "scheduled" ? t("notStarted") : t("connectFailed");

  const buy = () => {
    const p = state.pinned;
    if (!p) return;
    addToCart({
      productId: p.productId,
      inventoryId: p.inventoryId,
      sellerId: p.sellerId,
      name: p.name,
      image: p.image,
      price: p.price,
      qty: 1,
    });
    router.push(state.voucher ? `/checkout?voucher=${encodeURIComponent(state.voucher)}` : "/checkout");
  };

  return (
    <main className="mx-auto max-w-[1280px] px-6 py-8">
      <div className="mb-4 flex flex-wrap items-baseline gap-x-4">
        <h1 className="text-xl font-extrabold text-deep-navy">{session.title}</h1>
        <span className="text-sm text-on-surface-variant">{session.sellerName}</span>
        {!ended && <span className="text-sm font-semibold text-red-600">{t("watching", { count: viewersCount(state.viewers) })}</span>}
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="space-y-3">
          <div className="relative">
            {!ended && token ? (
              <LivePlayer url={token.url} token={token.token} />
            ) : (
              <div className="aspect-video w-full rounded-xl bg-black" />
            )}
            {ended && (
              <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/75 text-lg font-bold text-white">
                {t("ended")}
              </div>
            )}
            {notice && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-black/75 text-lg font-bold text-white">
                <span>{notice}</span>
                <button
                  type="button"
                  onClick={onRetry}
                  className="rounded-lg bg-white px-4 py-2 text-sm font-bold text-deep-navy"
                >
                  {tCommon("retry")}
                </button>
              </div>
            )}
          </div>
          {!ended && state.pinned && <PinnedCard product={state.pinned} onBuy={buy} />}
        </div>
        <LiveChat messages={state.messages} loggedIn={!!accessToken} onSend={send} serverError={error} onClearError={clearError} />
      </div>
    </main>
  );
}
