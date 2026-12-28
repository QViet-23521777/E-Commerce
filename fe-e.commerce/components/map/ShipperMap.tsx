"use client";

// Client-only (Leaflet touches `window`): load it through components/map/index.ts.
import "leaflet/dist/leaflet.css";
import { useEffect, useMemo } from "react";
import { useTranslations } from "next-intl";
import L from "leaflet";
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from "react-leaflet";
import MapChrome from "./MapChrome";
import { toLatLng, HCM_CENTER, type GeoPoint, type LatLng } from "@/lib/geo";
import type { ShipperJob } from "@/lib/tracking";

const HUB_COLOR = "#16a34a";
const ME_COLOR = "#dc2626";
const STOP_COLOR = "#0b1b3f";
const ROUTE_COLOR = "#1240e0";

function numberIcon(n: number, active: boolean): L.DivIcon {
  const bg = active ? ROUTE_COLOR : STOP_COLOR;
  return L.divIcon({
    className: "",
    html: `<div style="width:26px;height:26px;border-radius:9999px;background:${bg};color:#fff;border:2px solid #fff;display:flex;align-items:center;justify-content:center;font:700 12px/1 sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.4)">${n}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

const HUB_ICON = L.divIcon({
  className: "",
  html: `<div style="width:30px;height:30px;border-radius:8px;background:${HUB_COLOR};border:2px solid #fff;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 3px rgba(0,0,0,.4)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"><path d="M3 21V9l9-6 9 6v12M8 21v-8h8v8"/></svg></div>`,
  iconSize: [30, 30],
  iconAnchor: [15, 15],
});

const ME_ICON = L.divIcon({
  className: "",
  html: `<span class="relative flex h-5 w-5"><span class="absolute inline-flex h-full w-full rounded-full bg-[#dc2626] opacity-60 animate-ping"></span><span class="relative inline-flex h-5 w-5 rounded-full bg-[#dc2626] border-2 border-white"></span></span>`,
  iconSize: [20, 20],
  iconAnchor: [10, 10],
});

/** Fits the map when `fitKey` changes, not on every GPS tick. */
function Fit({ points, fitKey }: { points: LatLng[]; fitKey: string }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    map.fitBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: 16 });
    // The key stands in for the points.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, fitKey]);
  return null;
}

export default function ShipperMap({
  jobs,
  hub,
  me,
  target,
  targetId,
  line,
  straight,
}: {
  jobs: ShipperJob[];
  hub: { name: string; at: GeoPoint } | null;
  me: GeoPoint | null;
  /** Where the drawn way ends, and an id that changes with it. */
  target: GeoPoint | null;
  targetId: string;
  /** The way to draw; [] for none. */
  line: LatLng[];
  /** The line is only a straight one: no road is known. */
  straight: boolean;
}) {
  const t = useTranslations("shipper");
  const stops = useMemo(
    () =>
      jobs.flatMap((j, i) =>
        j.dest ? [{ job: j, n: i + 1, at: toLatLng(j.dest) }] : [],
      ),
    [jobs],
  );
  // The way being followed; without one, everything there is.
  const following = me && target;
  const fitPoints: LatLng[] = following
    ? [toLatLng(me), toLatLng(target)]
    : [...stops.map((s) => s.at), ...(hub ? [toLatLng(hub.at)] : []), ...(me ? [toLatLng(me)] : [])];
  const fitKey = following
    ? `way:${targetId}`
    : `all:${stops.map((s) => s.job.orderId).join()}:${!!hub}:${!!me}`;

  const legend = [
    ...(hub ? [{ color: HUB_COLOR, label: t("legendHub") }] : []),
    ...(me ? [{ color: ME_COLOR, label: t("legendMe") }] : []),
    ...(stops.length > 0 ? [{ color: STOP_COLOR, label: t("legendStop") }] : []),
  ];

  return (
    <div className="relative isolate h-full w-full">
      <MapContainer
        center={fitPoints[0] ?? HCM_CENTER}
        zoom={12}
        className="h-full w-full rounded-xl"
        scrollWheelZoom
        zoomControl={false}
      >
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution="© OpenStreetMap contributors" // i18n-ignore OpenStreetMap licence credit, a proper name
        />
        <MapChrome />
        <Fit points={fitPoints} fitKey={fitKey} />
        {line.length >= 2 && !straight && (
          <Polyline positions={line} pathOptions={{ color: "#ffffff", weight: 9, opacity: 0.9 }} interactive={false} />
        )}
        {line.length >= 2 && (
          <Polyline
            positions={line}
            pathOptions={{ color: ROUTE_COLOR, weight: straight ? 3 : 5, dashArray: straight ? "6 8" : undefined }}
            interactive={false}
          />
        )}
        {hub && (
          <Marker position={toLatLng(hub.at)} icon={HUB_ICON}>
            <Popup>{hub.name}</Popup>
          </Marker>
        )}
        {stops.map((s) => (
          <Marker key={s.job.orderId} position={s.at} icon={numberIcon(s.n, s.job.orderId === targetId)}>
            <Popup>
              <strong>{s.job.recipientName || t("stopN", { n: s.n })}</strong>
              {s.job.destAddress && <p className="text-xs">{s.job.destAddress}</p>}
            </Popup>
          </Marker>
        ))}
        {me && <Marker position={toLatLng(me)} icon={ME_ICON} zIndexOffset={1000} />}
      </MapContainer>
      {legend.length > 0 && (
        <ul className="absolute left-3 bottom-8 z-[500] rounded-lg bg-white/95 px-3 py-2 text-xs text-slate-800 shadow space-y-1">
          {legend.map((l) => (
            <li key={l.color} className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full" style={{ background: l.color }} />
              {l.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
