"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useParams, useRouter } from "next/navigation";
import LivePlayer from "@/components/live/LivePlayer";
import LiveChat from "@/components/live/LiveChat";
import PinnedCard from "@/components/live/PinnedCard";
import { useLiveRoom } from "@/components/live/useLiveRoom";
import { useGuestSocketRevival } from "@/components/live/useGuestSocketRevival";
import { getLive, viewerToken, viewersLabel, type LiveSession, type LiveToken } from "@/lib/live";
import { addToCart } from "@/lib/cart";
import { getAccessToken, subscribeAuth } from "@/lib/auth";

type Loaded = { id: string; session: LiveSession | null; token: LiveToken | null };

export default function LivePage() {
  const { id } = useParams<{ id: string }>();
  // Tagged with the id it was fetched for, so a stale result is never shown.
  const [loaded, setLoaded] = useState<Loaded | null>(null);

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
        if (!cancelled) setLoaded({ id, session, token });
      } catch {
        if (!cancelled) setLoaded({ id, session: null, token: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loaded?.id !== id) return <div className="min-h-[60vh]" />;
  if (!loaded.session) {
    return <p className="p-10 text-on-surface-variant">Không tìm thấy buổi live</p>;
  }
  // The reducer keeps no memory of the previous session: remount per id.
  return <LiveRoom key={id} session={loaded.session} token={loaded.token} />;
}

function LiveRoom({ session, token }: { session: LiveSession; token: LiveToken | null }) {
  const router = useRouter();
  useGuestSocketRevival();
  const { state, send, error } = useLiveRoom(session.id, {
    status: session.status,
    pinned: session.pinnedProduct,
    voucher: session.voucherCode,
    viewers: session.viewers,
  });
  const accessToken = useSyncExternalStore(subscribeAuth, getAccessToken, () => null);
  const ended = state.status === "ended" || session.status === "ended";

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
        {!ended && <span className="text-sm font-semibold text-red-600">{viewersLabel(state.viewers)}</span>}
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
                Buổi live đã kết thúc
              </div>
            )}
          </div>
          {!ended && state.pinned && <PinnedCard product={state.pinned} onBuy={buy} />}
        </div>
        <LiveChat messages={state.messages} loggedIn={!!accessToken} onSend={send} serverError={error} />
      </div>
    </main>
  );
}
