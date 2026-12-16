"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Warehouse, AlertCircle, Search, CheckCircle2, User, Truck } from "lucide-react";
import { PortalEyebrow } from "@/components/StaffHeader";
import { isLoggedIn } from "@/lib/auth";
import { shipperLabel, type ShipperProfile } from "@/lib/staff";
import { commonActions, filterHubShipments, shortOrderId, statusCounts } from "@/lib/hubList";
import {
  fetchMyHub,
  scanParcel,
  SCAN_LABEL,
  type HubShipment,
  type MyHub,
  type ScanType,
} from "@/lib/tracking";

const STATUS_LABEL: Record<string, string> = {
  created: "Chờ lấy hàng",
  picked_up: "Đã lấy hàng",
  in_transit: "Đang vận chuyển",
  in_customs: "Đang thông quan",
  at_hub: "Tại kho",
  out_for_delivery: "Đang giao",
  delivered: "Đã giao",
  cancelled: "Đã hủy",
};

const STATUS_TONE: Record<string, string> = {
  created: "bg-amber-50 text-amber-800 border-amber-200",
  picked_up: "bg-sky-50 text-sky-800 border-sky-200",
  in_transit: "bg-slate-50 text-slate-700 border-slate-200",
  in_customs: "bg-violet-50 text-violet-800 border-violet-200",
  at_hub: "bg-cyan-50 text-cyan-800 border-cyan-200",
  out_for_delivery: "bg-emerald-50 text-emerald-800 border-emerald-200",
};

// Filter chips, in the order a parcel moves through a hub.
const FILTER_ORDER = ["created", "picked_up", "in_transit", "in_customs", "at_hub", "out_for_delivery"];

const ACTION_BTN =
  "px-3 py-1.5 rounded-lg bg-primary-container text-deep-navy text-xs font-bold border-2 border-transparent hover:border-deep-navy active:scale-[0.97] transition-all disabled:opacity-50";

export default function HubPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<MyHub | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Shipper picked for "Đang giao", per parcel row and for a multi-selection.
  const [rowShipper, setRowShipper] = useState<Record<string, string>>({});
  const [bulkShipper, setBulkShipper] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await fetchMyHub());
    } catch (e) {
      setError((e as { message?: string })?.message || "Không tải được dữ liệu kho.");
    }
  }, []);

  useEffect(() => {
    if (!isLoggedIn()) {
      router.replace("/hub/login");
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

  const profiles: ShipperProfile[] = useMemo(
    () => data?.shipperProfiles ?? (data?.shippers ?? []).map((id) => ({ userId: id, name: null, email: null })),
    [data],
  );
  const profileById = useMemo(() => new Map(profiles.map((p) => [p.userId, p])), [profiles]);
  // With a single shipper at the hub there is nothing to choose.
  const defaultShipper = profiles.length === 1 ? profiles[0].userId : "";

  const items = useMemo(() => data?.shipments ?? [], [data]);
  const counts = useMemo(() => statusCounts(items), [items]);
  const visible = useMemo(() => filterHubShipments(items, { status, query }), [items, status, query]);
  // Only parcels still on the list and with something to do can stay selected.
  const selectedItems = useMemo(
    () => items.filter((s) => selected.has(s.orderId) && s.nextActions.length > 0),
    [items, selected],
  );
  const bulkActions = useMemo(() => commonActions(selectedItems), [selectedItems]);
  const selectable = visible.filter((s) => s.nextActions.length > 0);
  const allVisibleSelected = selectable.length > 0 && selectable.every((s) => selected.has(s.orderId));

  function toggle(orderId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  }

  function toggleAllVisible() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) selectable.forEach((s) => next.delete(s.orderId));
      else selectable.forEach((s) => next.add(s.orderId));
      return next;
    });
  }

  /** Applies one action to the given parcels, one by one; reports what failed. */
  async function act(targets: HubShipment[], type: ScanType, shipperId?: string) {
    if (targets.length === 0) return;
    if (type === "out_for_delivery" && !shipperId) {
      setNotice("");
      setError(
        profiles.length === 0
          ? "Kho này chưa có shipper. Nhờ admin gán một shipper vào kho trước."
          : "Hãy chọn shipper để giao đơn này.",
      );
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    const failed: string[] = [];
    for (const s of targets) {
      try {
        await scanParcel(s.orderId, type, undefined, type === "out_for_delivery" ? shipperId : undefined);
      } catch (e) {
        failed.push(`${shortOrderId(s.orderId)}: ${(e as { message?: string })?.message || "thất bại"}`);
      }
    }
    const ok = targets.length - failed.length;
    if (ok > 0) {
      setNotice(
        targets.length === 1
          ? `${shortOrderId(targets[0].orderId)}: ${SCAN_LABEL[type]}`
          : `${SCAN_LABEL[type]}: ${ok}/${targets.length} kiện`,
      );
    }
    if (failed.length > 0) setError(failed.join(" · "));
    setSelected((prev) => {
      const next = new Set(prev);
      targets.forEach((s) => next.delete(s.orderId));
      return next;
    });
    // Usually a failure means the parcel moved on since the list was loaded: show where it is now.
    await load();
    setBusy(false);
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

  const chips = ["all", ...FILTER_ORDER.filter((k) => counts[k])];

  const shipperSelect = (value: string, onChange: (v: string) => void, label: string) => (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={label}
      className="h-8 px-2 border-2 border-deep-navy/20 rounded-lg bg-white text-xs text-on-surface max-w-[220px]"
    >
      <option value="">— Chọn shipper —</option>
      {profiles.map((p) => (
        <option key={p.userId} value={p.userId}>
          {shipperLabel(p)}
        </option>
      ))}
    </select>
  );

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-[960px] mx-auto px-4 sm:px-10 py-12 pb-32">
        <PortalEyebrow portal="hub">Nhân viên kho</PortalEyebrow>
        <div className="flex flex-wrap items-end justify-between gap-3 mb-8">
          <h1 className="text-display-lg-mobile text-on-surface">{data.hub.name}</h1>
          <p className="text-sm text-on-surface-variant">
            {items.length} kiện · {profiles.length} shipper
          </p>
        </div>

        {error && (
          <div className="mb-4 flex items-start gap-2 text-sm text-error border-2 border-error/30 bg-error/5 rounded-xl px-4 py-3">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{error}</span>
          </div>
        )}
        {notice && !error && (
          <div className="mb-4 flex items-center gap-2 text-sm text-emerald-800 border-2 border-emerald-200 bg-emerald-50 rounded-xl px-4 py-3">
            <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
          </div>
        )}

        <div className="border-2 border-deep-navy rounded-xl bg-surface-container-lowest">
          <div className="p-5 border-b border-outline-variant">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <h2 className="font-semibold text-on-surface">Kiện hàng tại kho</h2>
              <label className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-outline absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm mã đơn, người nhận, địa chỉ"
                  className="w-full h-9 pl-9 pr-3 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none"
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {chips.map((k) => (
                <button
                  key={k}
                  onClick={() => setStatus(k)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border-2 transition-colors ${
                    status === k
                      ? "bg-deep-navy text-white border-deep-navy"
                      : "bg-white text-deep-navy border-deep-navy/15 hover:border-deep-navy/40"
                  }`}
                >
                  {k === "all" ? "Tất cả" : STATUS_LABEL[k] ?? k} {counts[k] ?? 0}
                </button>
              ))}
            </div>
          </div>

          {items.length === 0 ? (
            <p className="p-5 text-sm text-on-surface-variant">Chưa có kiện hàng nào.</p>
          ) : visible.length === 0 ? (
            <p className="p-5 text-sm text-on-surface-variant">Không có kiện nào khớp bộ lọc.</p>
          ) : (
            <>
              <label className="px-5 py-2 flex items-center gap-3 text-xs text-on-surface-variant border-b border-outline-variant">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleAllVisible}
                  disabled={selectable.length === 0}
                  className="w-4 h-4 accent-deep-navy"
                />
                Chọn tất cả kiện đang hiện
              </label>
              <ul className="divide-y divide-outline-variant">
                {visible.map((s) => {
                  const canAct = s.nextActions.length > 0;
                  const carrier = s.shipperId ? profileById.get(s.shipperId) : undefined;
                  const rowPick = rowShipper[s.orderId] ?? defaultShipper;
                  return (
                    <li
                      key={s.orderId}
                      className={`px-5 py-3 flex flex-wrap items-center gap-3 ${selected.has(s.orderId) ? "bg-cyan-50/60" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(s.orderId)}
                        onChange={() => toggle(s.orderId)}
                        disabled={!canAct}
                        aria-label={`Chọn ${shortOrderId(s.orderId)}`}
                        className="w-4 h-4 accent-deep-navy disabled:opacity-30"
                      />
                      <div className="flex-1 min-w-[220px]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span title={s.orderId} className="text-sm font-mono font-bold text-deep-navy">
                            {shortOrderId(s.orderId)}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${STATUS_TONE[s.status] ?? "bg-slate-50 text-slate-700 border-slate-200"}`}
                          >
                            {STATUS_LABEL[s.status] ?? s.status}
                          </span>
                        </div>
                        <p className="text-xs text-on-surface-variant mt-0.5 flex items-center gap-1">
                          <User className="w-3 h-3 shrink-0" />
                          {[s.recipient, s.address].filter(Boolean).join(" · ") || "Chưa có thông tin người nhận"}
                        </p>
                        {s.status === "out_for_delivery" && (
                          <p className="text-xs text-emerald-800 mt-0.5 flex items-center gap-1">
                            <Truck className="w-3 h-3 shrink-0" />
                            {carrier ? shipperLabel(carrier) : "Shipper"} đang giao · chờ shipper xác nhận
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {s.nextActions.map((a) =>
                          a === "out_for_delivery" ? (
                            <span key={a} className="flex items-center gap-1.5">
                              {profiles.length > 1 &&
                                shipperSelect(
                                  rowPick,
                                  (v) => setRowShipper((m) => ({ ...m, [s.orderId]: v })),
                                  "Shipper giao hàng",
                                )}
                              <button
                                onClick={() => act([s], a, rowPick)}
                                disabled={busy || profiles.length === 0}
                                title={
                                  profiles.length === 0
                                    ? "Kho chưa có shipper"
                                    : profiles.length === 1
                                      ? `Giao cho ${shipperLabel(profiles[0])}`
                                      : undefined
                                }
                                className={ACTION_BTN}
                              >
                                {SCAN_LABEL[a]}
                              </button>
                            </span>
                          ) : (
                            <button key={a} onClick={() => act([s], a)} disabled={busy} className={ACTION_BTN}>
                              {SCAN_LABEL[a]}
                            </button>
                          ),
                        )}
                        {!canAct && s.status !== "out_for_delivery" && (
                          <span className="text-xs text-on-surface-variant">Chờ kho khác</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {profiles.length === 0 && items.some((s) => s.nextActions.includes("out_for_delivery")) && (
                <p className="px-5 py-3 text-xs text-on-surface-variant border-t border-outline-variant">
                  Kho chưa có shipper nên chưa thể bấm &quot;Đang giao&quot;. Nhờ admin gán shipper vào kho.
                </p>
              )}
            </>
          )}
        </div>
      </div>

      {selectedItems.length > 0 && (
        <div className="fixed bottom-0 inset-x-0 z-40 border-t-2 border-deep-navy bg-white/95 backdrop-blur">
          <div className="max-w-[960px] mx-auto px-4 sm:px-10 py-3 flex flex-wrap items-center gap-3">
            <span className="text-sm font-semibold text-on-surface">Đã chọn {selectedItems.length} kiện</span>
            {bulkActions.length === 0 ? (
              <span className="text-xs text-on-surface-variant">
                Các kiện đang ở bước khác nhau. Hãy chọn các kiện cùng trạng thái.
              </span>
            ) : (
              bulkActions.map((a) =>
                a === "out_for_delivery" ? (
                  <span key={a} className="flex items-center gap-1.5">
                    {shipperSelect(bulkShipper || defaultShipper, setBulkShipper, "Shipper cho các kiện đã chọn")}
                    <button
                      onClick={() => act(selectedItems, a, bulkShipper || defaultShipper)}
                      disabled={busy}
                      className={ACTION_BTN}
                    >
                      {SCAN_LABEL[a]} cho {selectedItems.length} kiện
                    </button>
                  </span>
                ) : (
                  <button key={a} onClick={() => act(selectedItems, a)} disabled={busy} className={ACTION_BTN}>
                    {SCAN_LABEL[a]} cho {selectedItems.length} kiện
                  </button>
                ),
              )
            )}
            <button
              onClick={() => setSelected(new Set())}
              disabled={busy}
              className="ml-auto px-3 py-1.5 rounded-lg border-2 border-deep-navy/20 text-xs font-semibold text-deep-navy hover:border-deep-navy"
            >
              Bỏ chọn
            </button>
            {busy && <Loader2 className="w-4 h-4 animate-spin text-on-surface-variant" />}
          </div>
        </div>
      )}
    </div>
  );
}
