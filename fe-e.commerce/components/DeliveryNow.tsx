"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Bike } from "lucide-react";
import { TrackingMap } from "@/components/map";
import { deliveryNow } from "@/lib/deliveryNow";
import type { GeoPoint } from "@/lib/geo";
import { routeOrigin } from "@/lib/shipperRoute";
import { useFormat } from "@/lib/useFormat";
import { fetchWay, type ShipperRoute, type TrackingView } from "@/lib/tracking";

const TICK_MS = 15_000;

/** The buyer's map, with a line saying whether the shipper is on the way to them. */
export default function DeliveryNow({ view, focusSeq }: { view: TrackingView; focusSeq: number | null }) {
  const t = useTranslations("tracking.now");
  const f = useFormat();
  const { orderId, lastLocation } = view;

  // The road is asked for again only after the shipper has really moved.
  const [from, setFrom] = useState<GeoPoint | null>(null);
  const origin = lastLocation ? routeOrigin(from, lastLocation) : null;
  if (origin !== from) setFrom(origin);
  const [way, setWay] = useState<{ from: GeoPoint; route: ShipperRoute | null } | null>(null);
  const asked = useRef(0);
  useEffect(() => {
    const mine = ++asked.current;
    if (!from) return;
    fetchWay(orderId)
      .catch(() => null)
      .then((route) => {
        if (mine === asked.current) setWay({ from, route });
      });
  }, [orderId, from]);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  // The last road stays until the next one is here, unless the shipper is no longer coming.
  const route = from && way ? way.route : null;
  const line = deliveryNow(view, route, now);
  return (
    <div className="space-y-3">
      {line && (
        <p role="status" className="flex items-center gap-2 text-sm text-on-surface">
          <Bike aria-hidden className="w-5 h-5 shrink-0" />
          <span>
            <span className="font-semibold">{t(line.key === "waiting" ? "waiting" : "coming")}</span>
            {line.key === "comingIn" && ` · ${t("minutes", { n: line.minutes })}`}
            {line.key === "comingSince" && ` · ${t("since", { time: f.time(line.at) })}`}
          </span>
        </p>
      )}
      <TrackingMap view={view} focusSeq={focusSeq} way={route?.polyline ?? null} />
    </div>
  );
}
