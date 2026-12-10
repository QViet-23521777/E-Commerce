"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Warehouse, AlertCircle } from "lucide-react";
import { isLoggedIn } from "@/lib/auth";
import { shipperLabel } from "@/lib/staff";
import {
  fetchMyHub,
  scanParcel,
  SCAN_LABEL,
  SCAN_TYPES,
  type MyHub,
  type ScanType,
} from "@/lib/tracking";

const STATUS_LABEL: Record<string, string> = {
  created: "Chờ lấy hàng",
  picked_up: "Đã lấy hàng",
  in_transit: "Đang vận chuyển",
  at_hub: "Tại kho",
  out_for_delivery: "Đang giao",
  delivered: "Đã giao",
  cancelled: "Đã hủy",
};

export default function HubPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<MyHub | null>(null);
  const [orderId, setOrderId] = useState("");
  const [busy, setBusy] = useState(false);
  const [shipperId, setShipperId] = useState("");
  const [error, setError] = useState("");

  // With a single shipper at the hub there is nothing to choose.
  const chosenShipper = shipperId || (data?.shippers.length === 1 ? data.shippers[0] : "");

  const load = useCallback(async () => {
    try {
      setData(await fetchMyHub());
    } catch (e) {
      setError((e as { message?: string })?.message || "Không tải được dữ liệu kho.");
    }
  }, []);

  useEffect(() => {
    if (!isLoggedIn()) {
      router.replace("/login?redirect=/hub");
      return;
    }
    let cancelled = false;
    fetchMyHub()
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (!cancelled)
          setError((e as { message?: string })?.message || "Không tải được dữ liệu kho.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  // A shipper or another hub can move a parcel while this page sits open; keep
  // the list fresh so staff do not act on a status that has already changed.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  async function scan(id: string, type: ScanType) {
    const target = id.trim();
    if (!target) {
      setError("Vui lòng nhập mã đơn hàng.");
      return;
    }
    if (type === "out_for_delivery" && !chosenShipper) {
      setError(
        data && data.shippers.length === 0
          ? "Kho này chưa có shipper. Nhờ admin gán một shipper vào kho trước."
          : "Hãy chọn shipper để giao đơn này.",
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      await scanParcel(target, type, undefined, type === "out_for_delivery" ? chosenShipper : undefined);
      if (id === orderId) setOrderId("");
      await load();
    } catch (e) {
      setError((e as { message?: string })?.message || "Quét thất bại.");
      // Usually the parcel moved on since the list was loaded: show where it is now.
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-on-surface-variant" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center px-4">
        <div className="text-center max-w-sm">
          <Warehouse className="w-12 h-12 text-outline mx-auto mb-4" />
          <p className="text-on-surface">Tài khoản này chưa được gán vào kho nào.</p>
          {error && <p className="text-sm text-error mt-3">{error}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-[900px] mx-auto px-4 sm:px-10 py-12">
        <p className="text-label-caps text-primary mb-1">Nhân viên kho</p>
        <h1 className="text-display-lg-mobile text-on-surface mb-8">{data.hub.name}</h1>

        {error && (
          <div className="mb-6 flex items-center gap-2 text-sm text-error border-2 border-error/30 bg-error/5 rounded-xl px-4 py-3">
            <AlertCircle className="w-4 h-4 shrink-0" /> {error}
          </div>
        )}

        <div className="border-2 border-deep-navy rounded-xl p-6 bg-surface-container-lowest mb-6">
          <h2 className="font-semibold text-on-surface mb-3">Quét kiện hàng</h2>
          <input
            type="text"
            value={orderId}
            onChange={(e) => setOrderId(e.target.value)}
            placeholder="Mã đơn hàng"
            className="w-full h-10 px-4 mb-3 border-2 border-deep-navy/20 rounded-xl bg-white text-sm font-mono text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors"
          />
          {data.shippers.length === 0 && (
            <p className="mb-3 text-xs text-on-surface-variant">
              Kho chưa có shipper: chưa thể bấm &quot;Đang giao&quot;.
            </p>
          )}
          {data.shippers.length > 0 && (
            <label className="flex items-center gap-2 mb-3 text-xs text-on-surface-variant">
              Shipper giao hàng
              <select
                value={chosenShipper}
                onChange={(e) => setShipperId(e.target.value)}
                className="h-9 px-2 border-2 border-deep-navy/20 rounded-lg bg-white text-xs text-on-surface"
              >
                <option value="">— Chọn shipper —</option>
                {(data.shipperProfiles ?? data.shippers.map((id) => ({ userId: id, name: null, email: null }))).map(
                  (p) => (
                    <option key={p.userId} value={p.userId}>
                      {shipperLabel(p)}
                    </option>
                  ),
                )}
              </select>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {SCAN_TYPES.map((t) => (
              <button
                key={t}
                onClick={() => scan(orderId, t)}
                disabled={busy}
                className="px-3 py-2 rounded-lg bg-primary-container text-deep-navy text-xs font-bold border-2 border-transparent hover:border-deep-navy active:scale-[0.97] transition-all disabled:opacity-50"
              >
                {SCAN_LABEL[t]}
              </button>
            ))}
          </div>
        </div>

        <div className="border-2 border-deep-navy rounded-xl p-6 bg-surface-container-lowest">
          <h2 className="font-semibold text-on-surface mb-4">Kiện hàng tại kho</h2>
          {data.shipments.length === 0 ? (
            <p className="text-sm text-on-surface-variant">Chưa có kiện hàng nào.</p>
          ) : (
            <ul className="divide-y divide-outline-variant">
              {data.shipments.map((s) => (
                <li key={s.orderId} className="py-3 flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <p className="text-sm font-mono font-bold text-deep-navy break-all">
                      {s.orderId}
                    </p>
                    <p className="text-xs text-on-surface-variant">
                      {STATUS_LABEL[s.status] ?? s.status}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {s.nextActions.map((a) => (
                      <button
                        key={a}
                        onClick={() => scan(s.orderId, a)}
                        disabled={busy}
                        className="px-2.5 py-1.5 rounded-lg border-2 border-deep-navy/20 text-xs font-semibold text-deep-navy hover:border-deep-navy active:scale-[0.97] transition-all disabled:opacity-50"
                      >
                        {SCAN_LABEL[a]}
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
