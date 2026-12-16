"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Warehouse, AlertCircle, Search, CheckCircle2 } from "lucide-react";
import AssignDialog from "@/components/dispatch/AssignDialog";
import DriverList from "@/components/dispatch/DriverList";
import DriverLog from "@/components/dispatch/DriverLog";
import HubParcelRow, { STATUS_LABEL } from "@/components/dispatch/HubParcelRow";
import IncomingList from "@/components/dispatch/IncomingList";
import TransportDialog from "@/components/dispatch/TransportDialog";
import { CARD, PRIMARY, SECONDARY, chip } from "@/components/dispatch/styles";
import { useDispatchRefresh } from "@/components/dispatch/useDispatchRefresh";
import { PortalEyebrow } from "@/components/StaffHeader";
import { isLoggedIn } from "@/lib/auth";
import {
  cancelDispatch,
  errorText,
  failureText,
  fetchHubDrivers,
  handOver,
  inParts,
  noteTransport,
  retryDispatch,
  scanMany,
  type BulkResult,
  type DriverCard,
  type Incoming,
} from "@/lib/dispatch";
import { canDispatchTogether, clock, parcelActions, remainingMs } from "@/lib/dispatchView";
import { commonActions, filterHubShipments, statusCounts } from "@/lib/hubList";
import { fetchMyHub, SCAN_LABEL, type HubShipment, type MyHub, type ScanType } from "@/lib/tracking";

// Filter chips, in the order a parcel moves through a hub.
const FILTER_ORDER = ["created", "picked_up", "in_transit", "in_customs", "at_hub", "out_for_delivery"];

type Loaded = { hub: MyHub | null; drivers: DriverCard[]; incoming: Incoming[]; at: number };
type Open =
  | { kind: "assign"; parcels: HubShipment[]; driverId?: string }
  | { kind: "log"; driver: DriverCard }
  | { kind: "transport"; parcels: HubShipment[]; leaving: boolean }
  | null;

const loadAll = async (): Promise<Loaded> => {
  const hub = await fetchMyHub();
  const people = hub ? await fetchHubDrivers() : { drivers: [], incoming: [] };
  return { hub, ...people, at: performance.now() };
};

export default function HubPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Apart from `error`: the next good reload clears it.
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Open>(null);
  // performance.now(), refreshed every second while an offer is open.
  const [clockMs, setClockMs] = useState(0);
  // Answers can arrive out of order; only the latest request may change the page.
  const asked = useRef(0);

  const load = useCallback(async () => {
    const n = ++asked.current;
    try {
      const next = await loadAll();
      if (n !== asked.current) return;
      setData(next);
      setLoadError("");
    } catch (e) {
      if (n === asked.current) setLoadError(errorText(e, "Không tải được dữ liệu kho."));
    }
  }, []);

  useEffect(() => {
    if (!isLoggedIn()) {
      router.replace("/hub/login");
      return;
    }
    const n = ++asked.current;
    loadAll()
      .then((next) => {
        if (n === asked.current) setData(next);
      })
      .catch((e) => {
        if (n === asked.current) setLoadError(errorText(e, "Không tải được dữ liệu kho."));
      })
      .finally(() => setLoading(false));
  }, [router]);

  // A driver or another hub can move a parcel while this page sits open; the
  // socket says so at once, the timer covers a broken connection.
  const reload = useCallback(() => void load(), [load]);
  useDispatchRefresh(reload, busy);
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

  const hub = data?.hub ?? null;
  const items = useMemo(() => hub?.shipments ?? [], [hub]);
  const driverById = useMemo(() => new Map((data?.drivers ?? []).map((d) => [d.userId, d])), [data]);
  const counts = useMemo(() => statusCounts(items), [items]);
  const visible = useMemo(() => filterHubShipments(items, { status, query }), [items, status, query]);
  const anyOffer = items.some((s) => s.dispatch?.expiresAt);

  useEffect(() => {
    if (!anyOffer) return;
    const timer = window.setInterval(() => setClockMs(performance.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [anyOffer]);

  const usable = (s: HubShipment) => {
    const can = parcelActions(s);
    return can.dispatch || can.handOver || can.scans.length > 0;
  };
  // Only parcels still on the list and with something to do can stay selected.
  const selectedItems = items.filter((s) => selected.has(s.orderId) && usable(s));
  const selectable = visible.filter(usable);
  const allVisibleSelected = selectable.length > 0 && selectable.every((s) => selected.has(s.orderId));
  const together = canDispatchTogether(selectedItems);
  const actions = selectedItems.map(parcelActions);
  const allHandOver = actions.length > 0 && actions.every((a) => a.handOver);
  const commonScans = commonActions(actions.map((a) => ({ nextActions: a.scans })));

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

  /** Runs one piece of work, then shows the list as it is now, also after a failure. */
  async function run(work: () => Promise<{ ok: string; failed?: string }>, touched: string[]) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { ok, failed } = await work();
      if (ok) setNotice(ok);
      if (failed) setError(failed);
    } catch (e) {
      setError(errorText(e, "Thao tác thất bại."));
    }
    setSelected((prev) => new Set([...prev].filter((id) => !touched.includes(id))));
    await load();
    setBusy(false);
  }

  const ids = (parcels: HubShipment[]) => parcels.map((s) => s.orderId);

  const scanAll = (parcels: HubShipment[], type: ScanType, transport?: { company: string; ref: string }) =>
    run(async () => {
      const r = await inParts(ids(parcels), (part) => scanMany(part, type, transport));
      return { ok: r.done.length ? `${SCAN_LABEL[type]}: ${r.done.length}/${parcels.length} kiện` : "", failed: failureText(r.failed) };
    }, ids(parcels));

  function scan(parcels: HubShipment[], type: ScanType) {
    // A flight or ship is leaving: ask which one first.
    if (type === "departed_hub") setOpen({ kind: "transport", parcels, leaving: true });
    else void scanAll(parcels, type);
  }

  const handOverAll = (parcels: HubShipment[]) =>
    run(async () => {
      const byDispatch = new Map<string, string[]>();
      for (const s of parcels) byDispatch.set(s.dispatch!.id, [...(byDispatch.get(s.dispatch!.id) ?? []), s.orderId]);
      const all: BulkResult = { done: [], failed: [] };
      for (const [dispatchId, orderIds] of byDispatch) {
        const r = await inParts(orderIds, (part) => handOver(dispatchId, part));
        all.done.push(...r.done);
        all.failed.push(...r.failed);
      }
      return { ok: all.done.length ? `Đã bàn giao ${all.done.length} kiện` : "", failed: failureText(all.failed) };
    }, ids(parcels));

  /** A row's button acts on its whole load; say so when that is more than this parcel. */
  const sure = (s: HubShipment, what: string) => {
    const n = s.dispatch!.orderIds.length;
    return n === 1 || window.confirm(`${what} cả lượt ${n} kiện chứ không chỉ kiện này?`);
  };
  const cancel = (s: HubShipment) => {
    if (!sure(s, s.carrier ? "Lấy lại" : "Huỷ giao")) return;
    void run(async () => {
      await cancelDispatch(s.dispatch!.id);
      return { ok: s.carrier ? "Đã lấy lại các kiện chưa bàn giao" : "Đã huỷ lượt giao việc" };
    }, []);
  };
  const retry = (s: HubShipment) => {
    if (!sure(s, "Gửi lại từ đầu")) return;
    void run(async () => {
      await retryDispatch(s.dispatch!.id);
      return { ok: "Đã gửi lại đơn từ đầu" };
    }, []);
  };
  const saveTransport = (parcels: HubShipment[], p: { company: string; ref: string }) =>
    run(async () => {
      for (const s of parcels) await noteTransport(s.orderId, p);
      return { ok: "Đã lưu thông tin chuyến" };
    }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-on-surface-variant" />
      </div>
    );
  }

  if (!data || !hub) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center px-4">
        <div className="text-center max-w-sm">
          <Warehouse className="w-12 h-12 text-outline mx-auto mb-4" />
          <p className="text-on-surface">
            {data ? "Tài khoản này chưa được gán vào kho nào." : "Chưa tải được dữ liệu kho."}
          </p>
          {loadError && <p className="text-sm text-error mt-3">{loadError}</p>}
        </div>
      </div>
    );
  }

  const asking = (s: HubShipment): string | null => {
    if (!s.dispatch?.offeredTo || !s.dispatch.expiresAt) return null;
    const who = driverById.get(s.dispatch.offeredTo)?.code ?? "người chở của kho khác";
    const left = remainingMs(s.dispatch.expiresAt, hub.serverNow, Math.max(0, clockMs - data.at));
    return `${who} (${clock(left)})`;
  };

  const chips = ["all", ...FILTER_ORDER.filter((k) => counts[k])];
  const free = data.drivers.filter((d) => d.state === "free").length;

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-[1100px] mx-auto px-4 sm:px-10 py-12 pb-32">
        <PortalEyebrow portal="hub">Nhân viên kho</PortalEyebrow>
        <div className="flex flex-wrap items-end justify-between gap-3 mb-8">
          <h1 className="text-display-lg-mobile text-on-surface">{hub.hub.name}</h1>
          <p className="text-sm text-on-surface-variant">
            {items.length} kiện · {free}/{data.drivers.length} người chở đang rảnh
          </p>
        </div>

        {(error || loadError) && (
          <div role="alert" className="mb-4 flex items-start gap-2 text-sm text-error border-2 border-error/30 bg-error/5 rounded-xl px-4 py-3">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{[error, loadError].filter(Boolean).join(" · ")}</span>
          </div>
        )}
        {notice && (
          <div role="status" className="mb-4 flex items-center gap-2 text-sm text-emerald-800 border-2 border-emerald-200 bg-emerald-50 rounded-xl px-4 py-3">
            <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
          </div>
        )}

        <div className="space-y-6">
          <DriverList
            drivers={data.drivers}
            canAssign={together && !busy}
            onAssign={(d) => setOpen({ kind: "assign", parcels: selectedItems, driverId: d.userId })}
            onLog={(driver) => setOpen({ kind: "log", driver })}
          />
          <IncomingList incoming={data.incoming} />

          <section className={CARD}>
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
                  <button key={k} onClick={() => setStatus(k)} aria-pressed={status === k} className={chip(status === k)}>
                    {k === "all" ? "Tất cả" : (STATUS_LABEL[k] ?? k)} {counts[k] ?? 0}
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
                  {visible.map((s) => (
                    <HubParcelRow
                      key={s.orderId}
                      parcel={s}
                      selected={selected.has(s.orderId)}
                      busy={busy}
                      asking={asking(s)}
                      hubName={hub.hub.name}
                      onToggle={() => toggle(s.orderId)}
                      onDispatch={() => setOpen({ kind: "assign", parcels: [s] })}
                      onHandOver={() => void handOverAll([s])}
                      onScan={(type) => scan([s], type)}
                      onNoteTransport={() => setOpen({ kind: "transport", parcels: [s], leaving: false })}
                      onCancel={() => cancel(s)}
                      onRetry={() => retry(s)}
                    />
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      </div>

      {selectedItems.length > 0 && (
        <div className="fixed bottom-0 inset-x-0 z-40 border-t-2 border-deep-navy bg-white/95 backdrop-blur">
          <div className="max-w-[1100px] mx-auto px-4 sm:px-10 py-3 flex flex-wrap items-center gap-3">
            <span className="text-sm font-semibold text-on-surface">Đã chọn {selectedItems.length} kiện</span>
            {together && (
              <button onClick={() => setOpen({ kind: "assign", parcels: selectedItems })} disabled={busy} className={PRIMARY}>
                Giao đơn {selectedItems.length} kiện
              </button>
            )}
            {allHandOver && (
              <button onClick={() => void handOverAll(selectedItems)} disabled={busy} className={PRIMARY}>
                Bàn giao {selectedItems.length} kiện
              </button>
            )}
            {commonScans.map((a) => (
              <button key={a} onClick={() => scan(selectedItems, a)} disabled={busy} className={PRIMARY}>
                {SCAN_LABEL[a]} cho {selectedItems.length} kiện
              </button>
            ))}
            {!together && !allHandOver && commonScans.length === 0 && (
              <span className="text-xs text-on-surface-variant">
                {selectedItems.every((s) => s.dispatchable)
                  ? "Các kiện phải cùng điểm đến kế tiếp."
                  : "Các kiện đang ở bước khác nhau. Hãy chọn các kiện cùng trạng thái."}
              </span>
            )}
            <button onClick={() => setSelected(new Set())} disabled={busy} className={`ml-auto ${SECONDARY}`}>
              Bỏ chọn
            </button>
            {busy && <Loader2 className="w-4 h-4 animate-spin text-on-surface-variant" />}
          </div>
        </div>
      )}

      {open?.kind === "assign" && (
        <AssignDialog
          orderIds={ids(open.parcels)}
          route={open.parcels[0].nextLeg ? `${open.parcels[0].nextLeg.from} → ${open.parcels[0].nextLeg.to}` : ""}
          lastMile={open.parcels[0].nextLeg?.mode === "last_mile"}
          drivers={data.drivers}
          initial={open.driverId}
          onClose={() => setOpen(null)}
          onSent={() => {
            setOpen(null);
            setSelected(new Set());
            setError("");
            setNotice("Đã gửi đơn, đang chờ người chở trả lời");
            void load();
          }}
        />
      )}
      {open?.kind === "log" && <DriverLog driver={open.driver} onClose={() => setOpen(null)} />}
      {open?.kind === "transport" && (
        <TransportDialog
          count={open.parcels.length}
          mode={open.parcels[0].nextLeg?.mode === "sea" ? "sea" : "air"}
          initial={open.parcels[0].transport}
          submitLabel={open.leaving ? "Rời kho" : "Lưu"}
          onClose={() => setOpen(null)}
          onSubmit={(p) => {
            const { parcels, leaving } = open;
            setOpen(null);
            void (leaving ? scanAll(parcels, "departed_hub", p) : saveTransport(parcels, p));
          }}
        />
      )}
    </div>
  );
}
