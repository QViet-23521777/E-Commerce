"use client";

// Client-only (Leaflet touches `window`): load it through components/map/index.ts.
import "leaflet/dist/leaflet.css";
import { useEffect, useMemo } from "react";
import L from "leaflet";
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import MapChrome from "./MapChrome";
import { toLatLng, HCM_CENTER, type LatLng } from "@/lib/geo";
import type { ShipperJob } from "@/lib/tracking";

function numberIcon(n: number, active: boolean): L.DivIcon {
  const bg = active ? "#1240e0" : "#0b1b3f";
  return L.divIcon({
    className: "",
    html: `<div style="width:26px;height:26px;border-radius:9999px;background:${bg};color:#fff;border:2px solid #fff;display:flex;align-items:center;justify-content:center;font:700 12px/1 sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.4)">${n}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

const ME_ICON = L.divIcon({
  className: "",
  html: `<span class="relative flex h-4 w-4"><span class="absolute inline-flex h-full w-full rounded-full bg-[#16a34a] opacity-60 animate-ping"></span><span class="relative inline-flex h-4 w-4 rounded-full bg-[#16a34a] border-2 border-white"></span></span>`,
  iconSize: [16, 16],
  iconAnchor: [8, 8],
});

/** Fits the map to the destinations once per set of jobs, not on every GPS tick. */
function Fit({ points }: { points: LatLng[] }) {
  const map = useMap();
  const key = points.map((p) => p.join(",")).join(";");
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) map.setView(points[0], 14);
    else map.fitBounds(L.latLngBounds(points), { padding: [32, 32] });
    // The key stands in for the array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key]);
  return null;
}

export default function ShipperMap({
  jobs,
  me,
  activeId,
}: {
  jobs: ShipperJob[];
  me: { lat: number; lng: number } | null;
  activeId: string | null;
}) {
  const stops = useMemo(
    () =>
      jobs.flatMap((j, i) =>
        j.dest ? [{ job: j, n: i + 1, at: toLatLng(j.dest) }] : [],
      ),
    [jobs],
  );
  const fitPoints = useMemo(() => stops.map((s) => s.at), [stops]);

  return (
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
      <Fit points={fitPoints} />
      {stops.map((s) => (
        <Marker key={s.job.orderId} position={s.at} icon={numberIcon(s.n, s.job.orderId === activeId)}>
          <Popup>
            <span className="font-mono text-xs">{s.job.orderId}</span>
            {s.job.destAddress && <p className="text-xs">{s.job.destAddress}</p>}
          </Popup>
        </Marker>
      ))}
      {me && <Marker position={[me.lat, me.lng]} icon={ME_ICON} zIndexOffset={1000} />}
    </MapContainer>
  );
}
