"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  errorNotice,
  fetchActivity,
  fetchAllDrivers,
  fetchOpenLegs,
  fetchPendingRequests,
  fetchStaffing,
  type ChangeRequest,
  type DriverCard,
  type LogEntry,
  type OpenLeg,
  type Staffing,
} from "@/lib/dispatch";
import AdminDrivers from "./AdminDrivers";
import AdminLegs from "./AdminLegs";
import AdminRequests from "./AdminRequests";
import AdminStaffing from "./AdminStaffing";
import { LogList } from "./DriverBits";
import { noticeText, type Notice } from "@/lib/i18nKeys";
import { CARD } from "./styles";
import { useDispatchRefresh } from "./useDispatchRefresh";

type Data = { drivers: DriverCard[]; legs: OpenLeg[]; requests: ChangeRequest[]; log: LogEntry[]; staffing: Staffing[] };

const fetchAll = async (): Promise<Data> => {
  const [drivers, legs, requests, log, staffing] = await Promise.all([
    fetchAllDrivers(),
    fetchOpenLegs(),
    fetchPendingRequests(),
    fetchActivity(),
    // An older server does not know this list.
    fetchStaffing().catch(() => []),
  ]);
  return { drivers, legs, requests, log, staffing };
};

/** Live picture of deliveries for admins; keeps itself current. */
export default function AdminDispatch({ onChange }: { onChange: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const t = useTranslations();
  const [error, setError] = useState<Notice | null>(null);

  const load = useCallback(() => {
    fetchAll()
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(errorNotice(e, "dispatch.admin.loadFailed")));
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

  if (!data) return <p className="text-sm text-on-surface-variant mb-6">{error ? noticeText(t, error) : t("common.loading")}</p>;
  return (
    <div className="space-y-6 mb-6">
      {error && <p className="text-sm text-error">{noticeText(t, error)}</p>}
      <AdminRequests
        requests={data.requests}
        onDone={() => {
          load();
          onChange();
        }}
      />
      <AdminStaffing hubs={data.staffing} />
      <AdminLegs legs={data.legs} />
      <div className="grid xl:grid-cols-[3fr_2fr] gap-6 items-start">
        <AdminDrivers drivers={data.drivers} />
        <section className={`${CARD} p-5`}>
          <h2 className="font-semibold text-on-surface mb-3">{t("dispatch.admin.latest")}</h2>
          <div className="max-h-[440px] overflow-y-auto">
            <LogList entries={data.log} showHub />
          </div>
        </section>
      </div>
    </div>
  );
}
