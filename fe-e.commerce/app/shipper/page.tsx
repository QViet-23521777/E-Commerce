"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Loader2, Bike, AlertCircle, WifiOff, MapPin } from "lucide-react";
import AgentAsk from "@/components/dispatch/AgentAsk";
import Chats from "@/components/dispatch/Chats";
import DutyBar from "@/components/dispatch/DutyBar";
import { LogList, useWhen } from "@/components/dispatch/DriverBits";
import { OFFER_ANSWERED } from "@/components/dispatch/OfferPopup";
import ParcelList from "@/components/dispatch/ParcelList";
import ProfileForm from "@/components/dispatch/ProfileForm";
import AreaForm from "@/components/dispatch/AreaForm";
import RequestForm from "@/components/dispatch/RequestForm";
import { CARD } from "@/components/dispatch/styles";
import { useDispatchRefresh } from "@/components/dispatch/useDispatchRefresh";
import { PortalEyebrow } from "@/components/StaffHeader";
import { errorNotice, fetchMyLog, type LogEntry } from "@/lib/dispatch";
import type { ChatTarget } from "@/lib/staffChat";
import { buyersOf } from "@/lib/staffChatView";
import { gpsNoticeKey, nextNoticeKey } from "@/lib/gpsNotice";
import { noticeText, tDesc, type Notice } from "@/lib/i18nKeys";
import { isLoggedIn } from "@/lib/auth";
import { legPoints, toLatLng, type GeoPoint } from "@/lib/geo";
import { shortOrderId } from "@/lib/orderCode";
import { useSlotText } from "@/lib/useSlotText";
import { distanceText, routeOrigin, routeTarget, straightMeters, targetKey } from "@/lib/shipperRoute";
import {
  completeJob,
  fetchShipperJobs,
  fetchShipperRoute,
  sendLocation,
  setTrip,
  type ShipperJob,
  type ShipperMe,
  type ShipperRoute,
} from "@/lib/tracking";
import { ShipperMap } from "@/components/map";

const SEND_EVERY_MS = 7_000;
const GPS_LOST_MS = 30_000;
/** How soon to ask again when no road came back. */
const ROUTE_RETRY_MS = 30_000;

type Dialog = { orderId: string; kind: "delivered" | "failed" } | null;

export default function ShipperPage() {
  const t = useTranslations();
  const slotText = useSlotText();
  const locale = useLocale();
  const at = useWhen();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<ShipperMe | null>(null);
  const [error, setError] = useState<Notice | null>(null);
  const [notice, setNotice] = useState("");
  const [me, setMe] = useState<GeoPoint | null>(null);
  // Where the drawn road starts: follows `me` in steps, so not every GPS tick asks for a road.
  const [origin, setOrigin] = useState<GeoPoint | null>(null);
  const [locationOff, setLocationOff] = useState(false);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [road, setRoad] = useState<{ key: string; route: ShipperRoute | null } | null>(null);
  const [routeTry, setRouteTry] = useState(0);
  const [gpsLost, setGpsLost] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [chatWith, setChatWith] = useState<ChatTarget | null>(null);

  const watchId = useRef<number | null>(null);
  const lastSent = useRef(0);
  const lastFix = useRef(0);
  const wakeLock = useRef<WakeLockSentinel | null>(null);
  const activeRef = useRef<string | null>(null);
  // The server remembers the trip, so it goes on after a reload.
  const activeId = data?.currentOrderId ?? null;

  const load = useCallback(async () => {
    const d = await fetchShipperJobs();
    setData(d);
    // The updates are extra: a failure must not hide the work itself.
    if (d) fetchMyLog().then(setLog, () => {});
    return d;
  }, []);
  const reload = useCallback(() => void load().catch(() => {}), [load]);
  useDispatchRefresh(reload);
  useEffect(() => {
    window.addEventListener(OFFER_ANSWERED, reload);
    return () => window.removeEventListener(OFFER_ANSWERED, reload);
  }, [reload]);

  const moveTo = useCallback((p: GeoPoint) => {
    setMe(p);
    setOrigin((prev) => routeOrigin(prev, p));
    setLocationOff(false);
  }, []);

  const acquireWake = useCallback(async () => {
    try {
      if (!("wakeLock" in navigator) || wakeLock.current) return;
      wakeLock.current = await navigator.wakeLock.request("screen");
      wakeLock.current.addEventListener("release", () => {
        wakeLock.current = null;
      });
    } catch {
      // Unsupported or refused: skip silently.
    }
  }, []);

  const quiet = useCallback(() => {
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
    activeRef.current = null;
    setGpsLost(false);
    void wakeLock.current?.release().catch(() => {});
    wakeLock.current = null;
  }, []);

  useEffect(() => {
    if (!isLoggedIn()) {
      router.replace("/shipper/login");
      return;
    }
    let cancelled = false;
    fetchShipperJobs()
      .then((d) => {
        if (cancelled) return;
        setData(d);
        if (d) fetchMyLog().then(setLog, () => {});
      })
      .catch((e) => {
        if (!cancelled)
          setError(errorNotice(e, "shipper.loadFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  // Where I am, from the moment the page opens; while delivering, the effect below watches instead.
  const isShipper = data !== null;
  useEffect(() => {
    if (!isShipper || activeId || !("geolocation" in navigator)) return;
    const id = navigator.geolocation.watchPosition(
      (pos) => moveTo({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) setLocationOff(true);
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [isShipper, activeId, moveTo]);

  const people = useMemo(() => (data ? buyersOf(data.jobs, data.parcels) : []), [data]);
  const base = data ? (data.workHub ?? data.hub) : null;
  const target = data && base ? routeTarget(data.jobs, pickedId, activeId, data.parcels, base) : null;
  const wayKey = targetKey(target);
  const wayOrder = target?.kind === "stop" ? target.orderId : undefined;
  useEffect(() => {
    if (!origin || !wayKey) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    fetchShipperRoute(origin, wayOrder)
      .catch(() => null)
      .then((route) => {
        if (cancelled) return;
        setRoad({ key: wayKey, route });
        if (!route) retry = setTimeout(() => setRouteTry((n) => n + 1), ROUTE_RETRY_MS);
      });
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [origin, wayKey, wayOrder, routeTry]);

  // Re-acquire the wake lock when the tab becomes visible again while delivering.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && activeRef.current) void acquireWake();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [acquireWake]);

  // Keep the list current: every 30 s and whenever the tab comes back.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void load().catch(() => {});
    };
    const id = setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  // "Mất tín hiệu GPS" when no position has arrived for 30 s.
  useEffect(() => {
    if (!activeId) return;
    const id = setInterval(() => {
      setGpsLost(Date.now() - lastFix.current > GPS_LOST_MS);
    }, 5_000);
    return () => clearInterval(id);
  }, [activeId]);

  // Sends the position for the current stop, and stops when it changes or the page closes.
  useEffect(() => {
    if (!activeId) return;
    const orderId = activeId;
    if (!("geolocation" in navigator)) return;
    lastSent.current = 0;
    lastFix.current = Date.now();
    activeRef.current = orderId;
    void acquireWake();
    watchId.current = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude: lat, longitude: lng, accuracy } = pos.coords;
        lastFix.current = Date.now();
        setGpsLost(false);
        moveTo({ lat, lng });
        if (Date.now() - lastSent.current < SEND_EVERY_MS) return;
        lastSent.current = Date.now();
        sendLocation(orderId, { lat, lng, accuracy })
          .then(() => {
            const r = { orderId, activeOrderId: activeRef.current, ok: true };
            setNotice((prev) => nextNoticeKey(prev, r) ?? "");
          })
          .catch(async (e) => {
            const status = (e as { status?: number })?.status;
            const r = { orderId, activeOrderId: activeRef.current, status, ok: false };
            setNotice((prev) => nextNoticeKey(prev, r) ?? "");
            const n = gpsNoticeKey(status);
            if (!n?.stop || orderId !== r.activeOrderId) return;
            try {
              const d = await load();
              if (!d) throw new Error("not a shipper"); // i18n-ignore internal error, never shown
            } catch {
              // Refresh failed (403 or nothing back): clear the list and say why.
              setData(null);
              setNotice("");
              setError({ key: n.key });
            }
          });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setError({ key: "shipper.noPermission" });
          setLocationOff(true);
        }
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
    );
    return quiet;
  }, [activeId, acquireWake, load, moveTo, quiet]);

  async function trip(step: Parameters<typeof setTrip>[0]) {
    if (step.action !== "stop" && !("geolocation" in navigator)) {
      setError({ key: "shipper.noGeo" });
      return;
    }
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      await setTrip(step);
      setPickedId(null); // the map leads to the current stop again
    } catch (e) {
      setError(errorNotice(e, "shipper.tripFailed"));
    }
    await load().catch(() => {});
    setBusy(false);
  }

  function openDialog(orderId: string, kind: "delivered" | "failed") {
    setNote("");
    setError(null);
    setDialog({ orderId, kind });
  }

  async function confirm() {
    if (!dialog) return;
    const text = note.trim();
    if (dialog.kind === "failed" && !text) {
      setError({ key: "shipper.reasonRequired" });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await completeJob(dialog.orderId, dialog.kind, text || undefined);
      setDialog(null);
      setPickedId(null);
      await load();
    } catch (e) {
      setError(errorNotice(e, "shipper.updateFailed"));
      // Usually the order changed elsewhere (e.g. closed at the hub): show the list as it is now.
      setDialog(null);
      await load().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  const answered = road !== null && road.key === wayKey;
  const route = answered ? road.route : null;
  const roadLine = useMemo(
    () =>
      route && origin
        ? legPoints({
            seq: 1,
            mode: "road",
            status: "in_transit",
            plannedMin: 0,
            departedAt: null,
            fromPoint: origin,
            toPoint: origin,
            shape: "path",
            polyline: route.polyline,
          })
        : [],
    [route, origin],
  );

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
          <Bike className="w-12 h-12 text-outline mx-auto mb-4" />
          <p className="text-on-surface">{t("shipper.notShipper")}</p>
          {error && <p className="text-sm text-error mt-3">{noticeText(t, error)}</p>}
        </div>
      </div>
    );
  }

  const jobs: ShipperJob[] = data.jobs;
  const workHub = data.workHub ?? data.hub;
  const { lat: hubLat, lng: hubLng } = workHub;
  const hubAt = hubLat !== undefined && hubLng !== undefined ? { lat: hubLat, lng: hubLng } : null;
  // A straight line only once the road is known to be missing, so it never flashes first.
  const straight = answered && !route;
  const line = route ? roadLine : straight && me && target ? [toLatLng(me), toLatLng(target.at)] : [];
  const nameOf = (j: ShipperJob, i: number) => j.recipientName || t("shipper.stopN", { n: i + 1 });
  /** How far a place is: by road for the one the map leads to, in a straight line for the others. */
  const wayText = (to: GeoPoint | null, key: string): string | null => {
    if (!me || !to) return null;
    if (key === wayKey && !answered) return null;
    if (key === wayKey && route) {
      return t("shipper.wayRoad", {
        distance: distanceText(route.distanceM, locale),
        minutes: Math.max(1, Math.round(route.durationS / 60)),
      });
    }
    return t("shipper.wayStraight", { distance: distanceText(straightMeters(me, to), locale) });
  };
  const dialogIndex = dialog ? jobs.findIndex((j) => j.orderId === dialog.orderId) : -1;
  const dialogJob = dialogIndex >= 0 ? jobs[dialogIndex] : null;

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-10 py-10">
        <PortalEyebrow portal="shipper">{t("shipper.eyebrow")}</PortalEyebrow>
        <h1 className="text-display-lg-mobile text-on-surface mb-6">{t("shipper.title")}</h1>

        {gpsLost && (
          <div className="mb-4 flex items-center gap-2 text-sm text-error border-2 border-error/30 bg-error/5 rounded-xl px-4 py-3">
            <WifiOff className="w-4 h-4 shrink-0" /> {t("shipper.gpsLost")}
          </div>
        )}
        {notice && (
          <div className="mb-4 flex items-center gap-2 text-sm text-on-surface border-2 border-deep-navy/20 rounded-xl px-4 py-3">
            <MapPin className="w-4 h-4 shrink-0" /> {tDesc(t, { key: notice })}
          </div>
        )}
        {error && !dialog && (
          <div className="mb-4 flex items-center gap-2 text-sm text-error border-2 border-error/30 bg-error/5 rounded-xl px-4 py-3">
            <AlertCircle className="w-4 h-4 shrink-0" /> {noticeText(t, error)}
          </div>
        )}

        <AgentAsk onDuty={data.profile.onDuty} onChange={reload} />
        <DutyBar profile={data.profile} onChange={reload} />

        <div className="grid lg:grid-cols-[380px_1fr] gap-6">
          <div className="space-y-6">
            <ParcelList parcels={data.parcels} onChange={reload} onMessage={(orderId) => setChatWith({ orderId })} />
            <div className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest">
              <h2 className="font-semibold text-on-surface mb-3">{t("shipper.info")}</h2>
              <dl className="text-sm space-y-1">
                <div className="flex justify-between gap-3">
                  <dt className="text-on-surface-variant">{t("shipper.hub")}</dt>
                  <dd className="font-semibold text-deep-navy text-right">{data.hub.name}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-on-surface-variant">{t("shipper.stopCount")}</dt>
                  <dd className="font-semibold text-deep-navy">{jobs.length}</dd>
                </div>
              </dl>
            </div>

            <div className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest">
              <h2 className="font-semibold text-on-surface mb-3">{t("shipper.stops")}</h2>
              {jobs.length > 0 && (
                <button
                  onClick={() => void trip(activeId ? { action: "stop" } : { action: "start", at: me })}
                  disabled={busy}
                  className={`mb-4 w-full px-4 py-2.5 rounded-lg text-sm font-bold border-2 disabled:opacity-50 ${activeId ? "border-deep-navy/20 text-deep-navy hover:border-deep-navy" : "bg-primary-container text-deep-navy border-transparent hover:border-deep-navy"}`}
                >
                  {t(activeId ? "shipper.pauseTrip" : "shipper.startTrip")}
                </button>
              )}
              {jobs.length === 0 ? (
                <p className="text-sm text-on-surface-variant">{t("shipper.noJobs")}</p>
              ) : (
                <ol className="space-y-3">
                  {jobs.map((j, i) => {
                    const active = activeId === j.orderId;
                    const shown = wayKey === j.orderId;
                    const way = wayText(j.dest, j.orderId);
                    return (
                      <li
                        key={j.orderId}
                        className={`rounded-xl border-2 p-3 ${active ? "border-primary-container bg-primary-container/10" : shown ? "border-primary-container" : "border-deep-navy/15"}`}
                      >
                        <button
                          type="button"
                          onClick={() => setPickedId(j.orderId)}
                          aria-pressed={shown}
                          title={t("shipper.showWay")}
                          className="flex w-full gap-3 text-left"
                        >
                          <span className="w-7 h-7 shrink-0 rounded-full bg-deep-navy text-white text-xs font-bold flex items-center justify-center">
                            {i + 1}
                          </span>
                          <span className="block min-w-0 flex-1">
                            {active && (
                              <span className="mb-1 inline-block rounded-full bg-primary-container px-2 py-0.5 text-xs font-bold text-[#0b1b3f]">
                                {t("shipper.onTheWay")}
                              </span>
                            )}
                            <span className="block text-sm font-bold text-deep-navy break-words">{nameOf(j, i)}</span>
                            <span className="block text-sm text-on-surface mt-0.5 break-words">
                              {j.destAddress || t("shipper.noAddress")}
                            </span>
                            {j.redeliver && (
                              <span className="block text-xs font-semibold text-on-surface mt-1">
                                {t("redelivery.appointment", { slot: slotText(j.redeliver.from) })}
                              </span>
                            )}
                            {!j.dest && (
                              <span className="block text-xs font-semibold text-error mt-1">{t("shipper.noPin")}</span>
                            )}
                            {way && <span className="block text-xs font-semibold text-on-surface mt-1">{way}</span>}
                            <span className="block text-xs text-on-surface-variant mt-0.5">
                              {t("shipper.eta", { time: (j.eta && at(j.eta)) || t("shipper.etaUnknown") })}
                            </span>
                            <span className="block text-xs text-on-surface-variant mt-0.5">
                              {t("shipper.orderCode", { code: shortOrderId(j.orderId) })}
                            </span>
                          </span>
                        </button>
                        <div className="flex flex-wrap gap-1.5 mt-3">
                          {activeId && !active && (
                            <button
                              onClick={() => void trip({ action: "next", orderId: j.orderId })}
                              disabled={busy}
                              className="px-2.5 py-1.5 rounded-lg bg-primary-container text-deep-navy text-xs font-bold border-2 border-transparent hover:border-deep-navy disabled:opacity-50"
                            >
                              {t("shipper.goFirst")}
                            </button>
                          )}
                          <button
                            onClick={() => openDialog(j.orderId, "delivered")}
                            className="px-2.5 py-1.5 rounded-lg border-2 border-deep-navy/20 text-xs font-semibold text-deep-navy hover:border-deep-navy"
                          >
                            {t("shipper.complete")}
                          </button>
                          <button
                            onClick={() => openDialog(j.orderId, "failed")}
                            className="px-2.5 py-1.5 rounded-lg border-2 border-error/30 text-xs font-semibold text-error hover:border-error"
                          >
                            {t("shipper.failed")}
                          </button>
                          <button
                            onClick={() => setChatWith({ orderId: j.orderId })}
                            className="px-2.5 py-1.5 rounded-lg border-2 border-deep-navy/20 text-xs font-semibold text-deep-navy hover:border-deep-navy"
                          >
                            {t("dispatch.chat.messageBuyer")}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </div>

          <div>
            {locationOff && !me && (
              <p className="mb-3 flex items-center gap-2 text-sm text-on-surface">
                <MapPin className="w-4 h-4 shrink-0" /> {t("shipper.locationOff")}
              </p>
            )}
            {target?.kind === "hub" && me && (
              <p className="mb-3 text-sm text-on-surface">
                <span className="font-semibold">{t("shipper.wayToHub", { hub: workHub.name })}</span>
                <span className="block">{wayText(target.at, wayKey)}</span>
              </p>
            )}
            <div className="h-[420px] lg:h-[calc(100vh-200px)] min-h-[360px] border-2 border-deep-navy rounded-xl overflow-hidden">
              <ShipperMap
                jobs={jobs}
                hub={hubAt && { name: workHub.name, at: hubAt }}
                me={me}
                target={target?.at ?? null}
                targetId={wayKey}
                line={line}
                straight={straight}
              />
            </div>
          </div>
        </div>

        <Chats portal="shipper" hub={data.hub} people={people} target={chatWith} />

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mt-6 items-start">
          <ProfileForm profile={data.profile} onChange={reload} />
          <RequestForm profile={data.profile} />
          <AreaForm profile={data.profile} />
          <section className={`${CARD} p-5`}>
            <h2 className="font-semibold text-on-surface mb-3">{t("shipper.hubNews")}</h2>
            <div className="max-h-80 overflow-y-auto">
              <LogList entries={log} showHub />
            </div>
          </section>
        </div>
      </div>

      {dialog && (
        <div
          className="fixed inset-0 z-[2000] bg-black/40 flex items-center justify-center px-4"
          role="dialog"
          aria-modal="true" // i18n-ignore ARIA token
          aria-labelledby="complete-title"
        >
          <div className="w-full max-w-md bg-white rounded-xl border-2 border-deep-navy p-6">
            <h3 id="complete-title" className="font-semibold text-on-surface mb-1">
              {dialog.kind === "delivered" ? t("shipper.complete") : t("shipper.failed")}
            </h3>
            <p className="text-sm text-on-surface-variant mb-3 break-words">
              {dialogJob && (
                <span className="block text-on-surface">
                  {[nameOf(dialogJob, dialogIndex), dialogJob.destAddress].filter(Boolean).join(" · ")}
                </span>
              )}
              {t("shipper.orderCode", { code: shortOrderId(dialog.orderId) })}
            </p>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder={
                dialog.kind === "delivered" ? t("shipper.notePlaceholder") : t("shipper.reasonPlaceholder")
              }
              className="w-full px-3 py-2 border-2 border-deep-navy/20 rounded-xl text-sm text-on-surface focus:border-primary-container outline-none"
            />
            {error && <p className="text-sm text-error mt-2">{noticeText(t, error)}</p>}
            <div className="flex justify-end gap-2 mt-4">
              <button
                onClick={() => {
                  setDialog(null);
                  setError(null);
                }}
                disabled={busy}
                className="px-4 py-2 rounded-lg border-2 border-deep-navy/20 text-sm font-semibold text-deep-navy disabled:opacity-50"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={confirm}
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-primary-container text-deep-navy text-sm font-bold border-2 border-transparent hover:border-deep-navy disabled:opacity-50"
              >
                {t("shipper.confirm")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
