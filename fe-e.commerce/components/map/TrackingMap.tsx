"use client";

// Client-only (Leaflet touches `window`): load it through components/map/index.ts.
import "leaflet/dist/leaflet.css";
import { useEffect, useMemo, useState } from "react";
import L from "leaflet";
import { MapContainer, Marker, Polyline, TileLayer, useMap } from "react-leaflet";
import MapChrome from "./MapChrome";
import { currentDot, legPoints, pointAlong, toLatLng, type LatLng } from "@/lib/geo";
import type { TrackingLeg, TrackingView } from "@/lib/tracking";

const DONE_COLOR = "#1240e0";
// Legs still ahead: the same blue, lighter and dashed. A grey line vanished
// into the map tiles, so buyers saw no route until the parcel arrived.
const PENDING_COLOR = "#5b7cf0";
const TICK_MS = 30_000;

function stopIcon(n: number): L.DivIcon {
  return L.divIcon({
    className: "",
    html: `<div style="width:24px;height:24px;border-radius:9999px;background:#0b1b3f;color:#fff;border:2px solid #fff;display:flex;align-items:center;justify-content:center;font:700 11px/1 sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.4)">${n}</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
}

const HOME_ICON = L.divIcon({
  className: "",
  html: `<div style="width:28px;height:28px;border-radius:9999px;background:#1240e0;color:#fff;border:2px solid #fff;display:flex;align-items:center;justify-content:center;font-size:14px;box-shadow:0 1px 3px rgba(0,0,0,.4)">⌂</div>`,
  iconSize: [28, 28],
  iconAnchor: [14, 14],
});

function glyphIcon(glyph: string): L.DivIcon {
  return L.divIcon({
    className: "",
    html: `<div style="width:22px;height:22px;border-radius:9999px;background:#fff;border:1px solid #94a3b8;display:flex;align-items:center;justify-content:center;font-size:12px">${glyph}</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

const PLANE_ICON = glyphIcon("✈");
const SHIP_ICON = glyphIcon("⛴");

const GPS_ICON = L.divIcon({
  className: "",
  html: `<span class="relative flex h-4 w-4"><span class="absolute inline-flex h-full w-full rounded-full bg-[#1240e0] opacity-60 animate-ping"></span><span class="relative inline-flex h-4 w-4 rounded-full bg-[#1240e0] border-2 border-white"></span></span>`,
  iconSize: [16, 16],
  iconAnchor: [8, 8],
});

const ESTIMATE_ICON = L.divIcon({
  className: "",
  html: `<span style="display:block;width:16px;height:16px;border-radius:9999px;border:3px solid #1240e0;background:transparent"></span>`,
  iconSize: [16, 16],
  iconAnchor: [8, 8],
});

const HUB_DOT_ICON = L.divIcon({
  className: "",
  html: `<span style="display:block;width:14px;height:14px;border-radius:9999px;background:#1240e0;border:2px solid #fff;box-shadow:0 0 0 2px #1240e0"></span>`,
  iconSize: [14, 14],
  iconAnchor: [7, 7],
});

function legStyle(leg: TrackingLeg): L.PathOptions {
  const done = leg.status === "done";
  const dash =
    leg.mode === "sea" && leg.shape === "arc"
      ? "1 8"
      : leg.mode === "air" && leg.shape === "arc"
        ? "10 8"
        : done
          ? undefined
          : "6 8";
  return {
    color: done ? DONE_COLOR : PENDING_COLOR,
    weight: 4,
    opacity: done ? 1 : 0.9,
    dashArray: dash,
    lineCap: "round",
  };
}

/** White under-stroke so a route stays readable over busy map tiles. */
const CASING: L.PathOptions = { color: "#ffffff", weight: 8, opacity: 0.85, lineCap: "round" };

/** Fits the map to the route once per route, and to a leg when one is focused. */
function Viewport({ all, focus, live }: { all: LatLng[]; focus: LatLng[] | null; live: LatLng[] }) {
  const map = useMap();
  const allKey = all.map((p) => p.join(",")).join(";");
  useEffect(() => {
    if (all.length === 0) return;
    if (all.length === 1) map.setView(all[0], 13);
    else map.fitBounds(L.latLngBounds(all), { padding: [24, 24] });
    // The key stands in for the array: refit only when the route itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, allKey]);
  // Once when the shipper sets out for this buyer, not at every new road.
  const coming = live.length >= 2;
  useEffect(() => {
    if (coming) map.fitBounds(L.latLngBounds(live), { padding: [32, 32], maxZoom: 16 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, coming]);
  const focusKey = focus ? focus.map((p) => p.join(",")).join(";") : "";
  useEffect(() => {
    if (!focus || focus.length === 0) return;
    if (focus.length === 1) map.panTo(focus[0]);
    else map.fitBounds(L.latLngBounds(focus), { padding: [32, 32] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, focusKey]);
  return null;
}

export default function TrackingMap({
  view,
  focusSeq,
  way = null,
}: {
  view: TrackingView;
  focusSeq?: number | null;
  /** The encoded road from the shipper to the buyer, drawn instead of the planned last leg. */
  way?: string | null;
}) {
  // Re-place the estimated dot every 30 s (tick) and on every push (a new `view`):
  // the clock is re-read whenever either changes, so a fresh departure is not
  // measured against a stale time.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), TICK_MS);
    return () => clearInterval(id);
  }, []);
  // `view` and `tick` are triggers, not inputs: re-read the clock when either changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => Date.now(), [view, tick]);

  const drawn = useMemo(
    () => view.legs.map((leg) => ({ leg, points: legPoints(leg) })),
    [view.legs],
  );
  const live = useMemo(() => {
    const last = view.legs[view.legs.length - 1];
    return way && last ? legPoints({ ...last, shape: "path", polyline: way }) : [];
  }, [way, view.legs]);
  const lines = live.length >= 2 ? drawn.filter((d) => d.leg.mode !== "last_mile") : drawn;

  // Stops in route order: every leg's end; the last one is the buyer's home.
  const stops = useMemo(() => {
    const out: { at: LatLng; key: string; icon: L.DivIcon }[] = [];
    let n = 0;
    view.legs.forEach((leg, i) => {
      if (!leg.toPoint) return;
      const home = i === view.legs.length - 1;
      if (!home) n++;
      out.push({
        at: toLatLng(leg.toPoint),
        key: home ? "home" : String(n),
        icon: home ? HOME_ICON : stopIcon(n),
      });
    });
    return out;
  }, [view.legs]);

  const all = useMemo(() => {
    const pts: LatLng[] = [];
    for (const d of drawn) pts.push(...d.points);
    for (const s of stops) pts.push(s.at);
    return pts;
  }, [drawn, stops]);

  const focus = useMemo(() => {
    if (focusSeq == null) return null;
    const d = drawn.find((x) => x.leg.seq === focusSeq);
    if (!d) return null;
    if (d.points.length > 0) return d.points;
    return d.leg.toPoint ? [toLatLng(d.leg.toPoint)] : null;
  }, [drawn, focusSeq]);

  const dot = currentDot(view, now);

  if (all.length === 0) return null;

  return (
    <div className="isolate relative z-0 h-64 sm:h-80 w-full overflow-hidden rounded-lg border-2 border-deep-navy">
      <MapContainer
        center={all[0]}
        zoom={6}
        scrollWheelZoom={false}
        zoomControl={false}
        className="h-full w-full"
      >
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution="© OpenStreetMap contributors" // i18n-ignore OpenStreetMap licence credit, a proper name
        />
        <MapChrome />
        <Viewport all={all} focus={focus} live={live} />
        {lines.map(({ leg, points }) =>
          points.length >= 2 ? (
            <Polyline key={`casing-${leg.seq}`} positions={points} pathOptions={CASING} interactive={false} />
          ) : null,
        )}
        {lines.map(({ leg, points }) =>
          points.length >= 2 ? (
            <Polyline key={`leg-${leg.seq}`} positions={points} pathOptions={legStyle(leg)} />
          ) : null,
        )}
        {lines.map(({ leg, points }) => {
          if (leg.shape !== "arc" || (leg.mode !== "air" && leg.mode !== "sea")) return null;
          const mid = pointAlong(points, 0.5);
          if (!mid) return null;
          return (
            <Marker
              key={`glyph-${leg.seq}`}
              position={mid}
              icon={leg.mode === "air" ? PLANE_ICON : SHIP_ICON}
              interactive={false}
            />
          );
        })}
        {live.length >= 2 && (
          <>
            <Polyline positions={live} pathOptions={CASING} interactive={false} />
            <Polyline positions={live} pathOptions={{ color: DONE_COLOR, weight: 5, lineCap: "round" }} interactive={false} />
          </>
        )}
        {stops.map((s) => (
          <Marker
            key={`stop-${s.key}`}
            position={s.at}
            icon={s.icon}
            interactive={false}
          />
        ))}
        {dot && (
          <Marker
            position={dot.at}
            icon={dot.kind === "gps" ? GPS_ICON : dot.kind === "estimate" ? ESTIMATE_ICON : HUB_DOT_ICON}
            interactive={false}
            zIndexOffset={1000}
          />
        )}
      </MapContainer>
    </div>
  );
}
