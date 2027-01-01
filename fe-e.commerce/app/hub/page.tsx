"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2, Warehouse, AlertCircle, Search, CheckCircle2 } from "lucide-react";
import AgentNotes from "@/components/dispatch/AgentNotes";
import Chats from "@/components/dispatch/Chats";
import { sentNotice } from "@/lib/agentNotes";
import type { ChatTarget } from "@/lib/staffChat";
import AssignDialog from "@/components/dispatch/AssignDialog";
import DriverList from "@/components/dispatch/DriverList";
import DriverLog from "@/components/dispatch/DriverLog";
import { problemText, type Problem } from "@/components/dispatch/DriverBits";
import HubParcelRow from "@/components/dispatch/HubParcelRow";
import IncomingList from "@/components/dispatch/IncomingList";
import TransportDialog from "@/components/dispatch/TransportDialog";
import { CARD, PRIMARY, SECONDARY, chip } from "@/components/dispatch/styles";
import { useDispatchRefresh } from "@/components/dispatch/useDispatchRefresh";
import { PortalEyebrow } from "@/components/StaffHeader";
import { isLoggedIn } from "@/lib/auth";
import {
  askDriver,
  cancelDispatch,
  createDispatch,
  errorNotice,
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
import { NEEDS_HUB, commonActions, filterHubShipments, statusCounts } from "@/lib/hubList";
import { noticeText, placeText, translateOr, type Notice } from "@/lib/i18nKeys";
import { fetchMyHub, type HubShipment, type MyHub, type ScanType } from "@/lib/tracking";

// Filter chips, in the order a parcel moves through a hub.
const FILTER_ORDER = [NEEDS_HUB, "created", "picked_up", "in_transit", "in_customs", "at_hub", "out_for_delivery"];

type Loaded = { hub: MyHub | null; drivers: DriverCard[]; incoming: Incoming[]; noShipper?: boolean; at: number };
type Open =
  | { kind: "assign"; parcels: HubShipment[]; driverId?: string; replaces?: string }
  | { kind: "log"; driver: DriverCard }
  | { kind: "transport"; parcels: HubShipment[]; leaving: boolean }
  | null;

const loadAll = async (): Promise<Loaded> => {
  const hub = await fetchMyHub();
  const people = hub ? await fetchHubDrivers() : { drivers: [], incoming: [] };
  return { hub, ...people, at: performance.now() };
};

export default function HubPage() {
  const t = useTranslations();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem | null>(null);
  // Apart from `error`: the next good reload clears it.
  const [loadError, setLoadError] = useState<Notice | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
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
      setLoadError(null);
    } catch (e) {
      if (n === asked.current) setLoadError(errorNotice(e, "hub.loadFailed"));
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
        if (n === asked.current) setLoadError(errorNotice(e, "hub.loadFailed"));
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

  const [chatWith, setChatWith] = useState<ChatTarget | null>(null);

  const hub = data?.hub ?? null;
  const items = useMemo(() => hub?.shipments ?? [], [hub]);
  const people = useMemo(() => (data?.drivers ?? []).map((d) => ({ driverCode: d.code, name: d.name })), [data]);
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
  async function run(work: () => Promise<{ ok: Notice | null; failed?: Problem | null }>, touched: string[]) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { ok, failed } = await work();
      if (ok) setNotice(ok);
      if (failed) setError(failed);
    } catch (e) {
      setError(errorNotice(e, "hub.actionFailed"));
    }
    setSelected((prev) => new Set([...prev].filter((id) => !touched.includes(id))));
    await load();
    setBusy(false);
  }

  const scanLabel = (type: string) => translateOr(t, `tracking.event.${type}`, type);
  /** A notice as text; the scan label is looked up now, so a language switch changes it too. */
  const showNotice = (n: Notice) =>
    "values" in n && n.values && "scan" in n.values
      ? noticeText(t, { key: n.key, values: { ...n.values, label: scanLabel(String(n.values.scan)) } })
      : noticeText(t, n);
  const ids = (parcels: HubShipment[]) => parcels.map((s) => s.orderId);

  const scanAll = (parcels: HubShipment[], type: ScanType, transport?: { company: string; ref: string }) =>
    run(async () => {
      const r = await inParts(ids(parcels), (part) => scanMany(part, type, transport));
      return {
        ok: r.done.length ? { key: "hub.scanDone", values: { scan: type, done: r.done.length, total: parcels.length } } : null,
        failed: r.failed.length ? { failed: r.failed } : null,
      };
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
      return {
        ok: all.done.length ? { key: "hub.handedOver", values: { count: all.done.length } } : null,
        failed: all.failed.length ? { failed: all.failed } : null,
      };
    }, ids(parcels));

  /** A row's button acts on its whole load; say so when that is more than this parcel. */
  const sure = (s: HubShipment, key: "hub.confirmTakeBack" | "hub.confirmCancel" | "hub.confirmResend") => {
    const n = s.dispatch!.orderIds.length;
    return n === 1 || window.confirm(t(key, { count: n }));
  };
  const cancel = (s: HubShipment) => {
    if (!sure(s, s.carrier ? "hub.confirmTakeBack" : "hub.confirmCancel")) return;
    void run(async () => {
      await cancelDispatch(s.dispatch!.id);
      return { ok: { key: s.carrier ? "hub.tookBack" : "hub.cancelled" } };
    }, []);
  };
  const retryLoad = (dispatchId: string) =>
    run(async () => {
      return { ok: { key: sentNotice(await retryDispatch(dispatchId), "hub.resent") } };
    }, []);
  const retry = (s: HubShipment) => {
    if (sure(s, "hub.confirmResend")) void retryLoad(s.dispatch!.id);
  };
  const ask = (d: DriverCard, dispatchId?: string) =>
    run(async () => {
      await askDriver(d.userId, dispatchId);
      return { ok: { key: "hub.asked", values: { code: d.code } } };
    }, []);
  const invite = (d: DriverCard, parcels: HubShipment[], dispatchId: string) =>
    run(async () => {
      await cancelDispatch(dispatchId);
      const sent = await createDispatch(parcels.map((s) => s.orderId), d.userId);
      return { ok: { key: sentNotice(sent, "hub.invited"), values: { code: d.code } } };
    }, []);
  const saveTransport = (parcels: HubShipment[], p: { company: string; ref: string }) =>
    run(async () => {
      for (const s of parcels) await noteTransport(s.orderId, p);
      return { ok: { key: "hub.transportSaved" } };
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
            {data ? t("hub.noHub") : t("hub.noData")}
          </p>
          {loadError && <p className="text-sm text-error mt-3">{noticeText(t, loadError)}</p>}
        </div>
      </div>
    );
  }

  const asking = (s: HubShipment): string | null => {
    if (!s.dispatch?.offeredTo || !s.dispatch.expiresAt) return null;
    const who = driverById.get(s.dispatch.offeredTo)?.code ?? t("hub.askingFallback");
    const left = remainingMs(s.dispatch.expiresAt, hub.serverNow, Math.max(0, clockMs - data.at));
    return `${who} (${clock(left)})`;
  };

  const parcelRow = (s: HubShipment, more: { hint?: string; extra?: ReactNode } = {}) => (
    <HubParcelRow
      key={s.orderId}
      parcel={s}
      selected={selected.has(s.orderId)}
      busy={busy}
      asking={asking(s)}
      hubName={hub.hub.name}
      {...more}
      onToggle={() => toggle(s.orderId)}
      onDispatch={() => setOpen({ kind: "assign", parcels: [s] })}
      onHandOver={() => void handOverAll([s])}
      onScan={(type) => scan([s], type)}
      onNoteTransport={() => setOpen({ kind: "transport", parcels: [s], leaving: false })}
      onCancel={() => cancel(s)}
      onRetry={() => retry(s)}
    />
  );

  const chips = ["all", ...FILTER_ORDER.filter((k) => counts[k])];
  const free = data.drivers.filter((d) => d.state === "free").length;

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-[1100px] mx-auto px-4 sm:px-10 py-12 pb-32">
        <PortalEyebrow portal="hub">{t("hub.eyebrow")}</PortalEyebrow>
        <div className="flex flex-wrap items-end justify-between gap-3 mb-8">
          <h1 className="text-display-lg-mobile text-on-surface">{hub.hub.name}</h1>
          <p className="text-sm text-on-surface-variant">
            {t("hub.summary", { count: items.length, free, total: data.drivers.length })}
          </p>
        </div>

        {(error || loadError) && (
          <div role="alert" className="mb-4 flex items-start gap-2 text-sm text-error border-2 border-error/30 bg-error/5 rounded-xl px-4 py-3">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{[error && problemText(t, error), loadError && noticeText(t, loadError)].filter(Boolean).join(" · ")}</span>
          </div>
        )}
        {notice && (
          <div role="status" className="mb-4 flex items-center gap-2 text-sm text-emerald-800 border-2 border-emerald-200 bg-emerald-50 rounded-xl px-4 py-3">
            <CheckCircle2 className="w-4 h-4 shrink-0" /> {showNotice(notice)}
          </div>
        )}

        <Chats portal="hub" hub={hub.hub} people={people} target={chatWith} raised={selectedItems.length > 0} />
        <div className="space-y-6">
          <AgentNotes
            parcels={items}
            drivers={data.drivers}
            noShipper={data.noShipper ?? false}
            busy={busy}
            renderParcel={parcelRow}
            onAsk={(d, dispatchId) => void ask(d, dispatchId)}
            onRetry={(dispatchId) => void retryLoad(dispatchId)}
            onInvite={(d, parcels, dispatchId) => void invite(d, parcels, dispatchId)}
            onAssign={(parcels, replaces) => setOpen({ kind: "assign", parcels, replaces })}
            onLog={(driver) => setOpen({ kind: "log", driver })}
          />
          <DriverList
            drivers={data.drivers}
            canAssign={together && !busy}
            onAssign={(d) => setOpen({ kind: "assign", parcels: selectedItems, driverId: d.userId })}
            onLog={(driver) => setOpen({ kind: "log", driver })}
            onMessage={(d) => setChatWith({ driverCode: d.code })}
          />
          <IncomingList incoming={data.incoming} />

          <section className={CARD}>
            <div className="p-5 border-b border-outline-variant">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <h2 className="font-semibold text-on-surface">{t("hub.parcelsAtHub")}</h2>
                <label className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-outline absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t("hub.searchPlaceholder")}
                    className="w-full h-9 pl-9 pr-3 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {chips.map((k) => (
                  <button key={k} onClick={() => setStatus(k)} aria-pressed={status === k} className={chip(status === k)}>
                    {k === "all" ? t("hub.all") : k === NEEDS_HUB ? t("hub.needsHub") : translateOr(t, `tracking.status.${k}`, k)} {counts[k] ?? 0}
                  </button>
                ))}
              </div>
            </div>

            {items.length === 0 ? (
              <p className="p-5 text-sm text-on-surface-variant">{t("hub.noParcels")}</p>
            ) : visible.length === 0 ? (
              <p className="p-5 text-sm text-on-surface-variant">{t("hub.noMatch")}</p>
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
                  {t("hub.selectAll")}
                </label>
                <ul className="divide-y divide-outline-variant">
                  {visible.map((s) => parcelRow(s))}
                </ul>
              </>
            )}
          </section>
        </div>
      </div>

      {selectedItems.length > 0 && (
        <div className="fixed bottom-0 inset-x-0 z-40 border-t-2 border-deep-navy bg-white/95 backdrop-blur">
          <div className="max-w-[1100px] mx-auto px-4 sm:px-10 py-3 flex flex-wrap items-center gap-3">
            <span className="text-sm font-semibold text-on-surface">{t("hub.selected", { count: selectedItems.length })}</span>
            {together && (
              <button onClick={() => setOpen({ kind: "assign", parcels: selectedItems })} disabled={busy} className={PRIMARY}>
                {t("hub.dispatchSelected", { count: selectedItems.length })}
              </button>
            )}
            {allHandOver && (
              <button onClick={() => void handOverAll(selectedItems)} disabled={busy} className={PRIMARY}>
                {t("hub.handOverSelected", { count: selectedItems.length })}
              </button>
            )}
            {commonScans.map((a) => (
              <button key={a} onClick={() => scan(selectedItems, a)} disabled={busy} className={PRIMARY}>
                {t("hub.scanSelected", { label: scanLabel(a), count: selectedItems.length })}
              </button>
            ))}
            {!together && !allHandOver && commonScans.length === 0 && (
              <span className="text-xs text-on-surface-variant">
                {selectedItems.every((s) => s.dispatchable)
                  ? t("hub.sameNext")
                  : t("hub.mixedSteps")}
              </span>
            )}
            <button onClick={() => setSelected(new Set())} disabled={busy} className={`ml-auto ${SECONDARY}`}>
              {t("hub.clearSelection")}
            </button>
            {busy && <Loader2 className="w-4 h-4 animate-spin text-on-surface-variant" />}
          </div>
        </div>
      )}

      {open?.kind === "assign" && (
        <AssignDialog
          orderIds={ids(open.parcels)}
          route={open.parcels[0].nextLeg ? `${placeText(t, open.parcels[0].nextLeg.from)} → ${placeText(t, open.parcels[0].nextLeg.to)}` : ""}
          appointments={open.parcels.flatMap((s) => (s.redeliver ? [s.redeliver.from] : []))}
          lastMile={open.parcels[0].nextLeg?.mode === "last_mile"}
          drivers={data.drivers}
          initial={open.driverId}
          replaces={open.replaces}
          taken={!!open.replaces && !items.some((s) => s.dispatch?.id === open.replaces && s.dispatch?.status !== "accepted")}
          onClose={() => setOpen(null)}
          onSent={(sent) => {
            setOpen(null);
            setSelected(new Set());
            setError(null);
            setNotice({ key: sentNotice(sent, "hub.sent") });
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
          submitLabel={open.leaving ? t("hub.leave") : t("hub.save")}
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
