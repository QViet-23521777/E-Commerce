"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Radio } from "lucide-react";
import { createLive, myLives, type LiveSession } from "@/lib/live";
import { studioErrorText } from "@/lib/liveStudio";
import { fetchMyProfile } from "@/lib/user";

const STATUS_LABEL = { scheduled: "Chưa bắt đầu", live: "Đang live", ended: "Đã kết thúc" } as const;

export default function ShopLivePage() {
  const [lives, setLives] = useState<LiveSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [shopName, setShopName] = useState("");
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    myLives()
      .then((l) => alive && setLives(l))
      .catch((e) => alive && setError(studioErrorText(e, "Không tải được danh sách")))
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
    const t = title.trim();
    if (!t || creating) return;
    setCreating(true);
    setError(null);
    try {
      // sellerName is the shop's display name; the server falls back to "Shop".
      const s = await createLive(t, shopName.trim());
      setLives((l) => [s, ...l]);
      setTitle("");
    } catch (err) {
      setError(studioErrorText(err as { status?: number; message?: string }, "Không tạo được buổi live"));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[900px] p-6 lg:p-8">
      <h1 className="mb-6 flex items-center gap-2 text-2xl font-bold text-deep-navy">
        <Radio className="h-6 w-6" /> Livestream
      </h1>

      <form onSubmit={create} className="mb-8 flex gap-2">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          placeholder="Tiêu đề buổi live"
          className="h-11 min-w-0 flex-1 rounded-xl border-2 border-deep-navy/20 bg-white px-4 text-sm outline-none focus:border-primary-container"
        />
        <button
          type="submit"
          disabled={!title.trim() || creating}
          className="h-11 rounded-xl bg-deep-navy px-5 text-sm font-bold text-white disabled:opacity-40"
        >
          Tạo buổi live
        </button>
      </form>
      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}

      {loading ? (
        <p className="text-on-surface-variant">Đang tải...</p>
      ) : lives.length === 0 ? (
        <p className="text-on-surface-variant">Hiện chưa có buổi live nào</p>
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
                  {STATUS_LABEL[s.status]}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
