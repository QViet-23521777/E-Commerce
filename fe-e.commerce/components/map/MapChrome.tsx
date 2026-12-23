"use client";

// Leaflet's own controls carry English text (zoom button titles, the "A JavaScript
// library…" title on its credit link). Put this inside a MapContainer created with
// zoomControl={false}, so the controls read in the chosen language.
import { useEffect } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useMap, ZoomControl } from "react-leaflet";

export default function MapChrome() {
  const t = useTranslations("map");
  const locale = useLocale();
  const map = useMap();
  useEffect(() => {
    map.attributionControl?.setPrefix('<a href="https://leafletjs.com">Leaflet</a>'); // i18n-ignore library credit, a proper name
  }, [map]);
  // ZoomControl reads its titles once, so a new language makes a new control.
  return <ZoomControl key={locale} position="topleft" zoomInTitle={t("zoomIn")} zoomOutTitle={t("zoomOut")} />;
}
