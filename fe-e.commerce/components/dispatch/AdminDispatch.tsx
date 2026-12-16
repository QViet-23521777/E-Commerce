"use client";

import { useCallback, useEffect, useState } from "react";
import {
  errorText,
  fetchActivity,
  fetchAllDrivers,
  fetchOpenLegs,
  fetchPendingRequests,
  type ChangeRequest,
  type DriverCard,
  type LogEntry,
  type OpenLeg,
} from "@/lib/dispatch";
import AdminDrivers from "./AdminDrivers";
import AdminLegs from "./AdminLegs";
import AdminRequests from "./AdminRequests";
import { LogList } from "./DriverBits";
import { CARD } from "./styles";
import { useDispatchRefresh } from "./useDispatchRefresh";

type Data = { drivers: DriverCard[]; legs: OpenLeg[]; requests: ChangeRequest[]; log: LogEntry[] };

const fetchAll = async (): Promise<Data> => {
  const [drivers, legs, requests, log] = await Promise.all([
    fetchAllDrivers(),
    fetchOpenLegs(),
    fetchPendingRequests(),
    fetchActivity(),
  ]);
  return { drivers, legs, requests, log };
};

/** Live picture of deliveries for admins; keeps itself current. */
export default function AdminDispatch({ onChange }: { onChange: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    fetchAll()
      .then((d) => {
        setData(d);
        setError("");
      })
      .catch((e) => setError(errorText(e, "Không tải được tình hình vận chuyển.")));
  }, []);

  useEffect(() => {
    load();
    const refresh = () => {
      if (document.visibilityState === "visible") load();
    };
    const timer = setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);
  // Admins hear about every hub, so they gather changes a little longer.
  useDispatchRefresh(load, false, 5_000);

  if (!data) return <p className="text-sm text-on-surface-variant mb-6">{error || "Đang tải…"}</p>;
  return (
    <div className="space-y-6 mb-6">
      {error && <p className="text-sm text-error">{error}</p>}
      <AdminRequests
        requests={data.requests}
        onDone={() => {
          load();
          onChange();
        }}
      />
      <AdminLegs legs={data.legs} />
      <div className="grid xl:grid-cols-[3fr_2fr] gap-6 items-start">
        <AdminDrivers drivers={data.drivers} />
        <section className={`${CARD} p-5`}>
          <h2 className="font-semibold text-on-surface mb-3">Hoạt động mới nhất</h2>
          <div className="max-h-[440px] overflow-y-auto">
            <LogList entries={data.log} showHub />
          </div>
        </section>
      </div>
    </div>
  );
}
