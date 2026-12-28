"use client";

// Client-only (Leaflet touches `window`): load it through components/map/index.ts.
import "leaflet/dist/leaflet.css";
import { useEffect, useMemo, useState } from "react";
import L from "leaflet";
import { useTranslations } from "next-intl";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";
import MapChrome from "./MapChrome";
import { LocateFixed, Loader2 } from "lucide-react";
import { defaultPinCenter, type LatLng } from "@/lib/geo";

export interface Pin {
  lat: number;
  lng: number;
}

const PIN_ICON = L.divIcon({
  className: "",
  html: `<div style="width:26px;height:26px;border-radius:9999px 9999px 9999px 0;transform:rotate(-45deg);background:#1240e0;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45)"></div>`, // i18n-ignore marker html
  iconSize: [26, 26],
  iconAnchor: [13, 26],
});

function Recenter({ at }: { at: LatLng }) {
  const map = useMap();
  const [lat, lng] = at;
  useEffect(() => {
    map.setView([lat, lng], Math.max(map.getZoom(), 13));
  }, [map, lat, lng]);
  return null;
}

function PlaceOnClick({ onPlace }: { onPlace: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPlace(e.latlng.lat, e.latlng.lng) });
  return null;
}

/**
 * The delivery location. No marker shows until the buyer clicks the map or uses
 * their current location, so nothing looks chosen when it is not. Without
 * `onChange` it only shows the location.
 */
export default function PinPicker({
  value,
  onChange,
  city,
}: {
  value: Pin | null;
  onChange?: (pin: Pin) => void;
  city?: string;
}) {
  const t = useTranslations("map");
  const at: LatLng = value ? [value.lat, value.lng] : defaultPinCenter(city);
  const [locating, setLocating] = useState(false);
  // Stored as a code and translated at render so a language switch updates it.
  const [geoError, setGeoError] = useState<"unsupported" | "failed" | null>(null);

  const commit = (lat: number, lng: number) => onChange?.({ lat, lng });

  const handlers = useMemo(
    () => ({
      dragend: (e: L.LeafletEvent) => {
        const ll = (e.target as L.Marker).getLatLng();
        commit(ll.lat, ll.lng);
      },
    }),
    // `commit` only closes over `onChange`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onChange],
  );

  const locateMe = () => {
    setGeoError(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoError("unsupported");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        commit(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        setLocating(false);
        setGeoError("failed");
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  return (
    <div>
      <div className="isolate relative z-0 h-56 w-full overflow-hidden rounded-lg border-2 border-deep-navy">
        <MapContainer center={at} zoom={13} scrollWheelZoom={false} zoomControl={false} className="h-full w-full">
          <TileLayer
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution="© OpenStreetMap contributors" // i18n-ignore license attribution
          />
          <MapChrome />
          <Recenter at={at} />
          {onChange && <PlaceOnClick onPlace={commit} />}
          {value && (
            <Marker position={at} icon={PIN_ICON} draggable={!!onChange} eventHandlers={onChange ? handlers : undefined} />
          )}
        </MapContainer>
      </div>
      {onChange && <div className="mt-2 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={locateMe}
          disabled={locating}
          className="inline-flex items-center gap-2 border-2 border-deep-navy rounded-lg px-3 py-1.5 text-button text-on-surface hover:bg-surface-container transition-colors disabled:opacity-50"
        >
          {locating ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <LocateFixed className="w-4 h-4" />
          )}
          {t("useMyLocation")}
        </button>
        <span className="text-xs text-on-surface-variant">
          {value
            ? t("pinned", {
                lat: value.lat.toFixed(5), // i18n-ignore coordinates stay plain numbers
                lng: value.lng.toFixed(5), // i18n-ignore coordinates stay plain numbers
              })
            : t("dragHint")}
        </span>
      </div>}
      {geoError && <p className="mt-1 text-xs text-error">{t(geoError === "unsupported" ? "geoUnsupported" : "geoFailed")}</p>}
    </div>
  );
}
