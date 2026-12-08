"use client";

import { useCallback, useEffect, useState } from "react";
import {
  assignHubStaff,
  assignShipper,
  fetchAdminHubs,
  removeHubStaff,
  removeShipper,
  simulate,
  type AdminHub,
} from "@/lib/tracking";

const INPUT =
  "h-10 px-3 border-2 border-deep-navy/20 rounded-lg bg-white text-sm text-on-surface focus:border-primary-container outline-none";
const BTN =
  "px-3 py-2 rounded-lg bg-primary-container text-deep-navy text-sm font-bold border-2 border-transparent hover:border-deep-navy disabled:opacity-50";
const BTN_GHOST =
  "px-3 py-2 rounded-lg border-2 border-deep-navy/20 text-sm font-semibold text-deep-navy hover:border-deep-navy disabled:opacity-50";

function AssignForm({
  title,
  hubs,
  onAssign,
  onRemove,
}: {
  title: string;
  hubs: AdminHub[];
  onAssign: (userId: string, hubCode: string) => Promise<void>;
  onRemove: (userId: string) => Promise<void>;
}) {
  const [userId, setUserId] = useState("");
  const [hubCode, setHubCode] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>, ok: string) {
    setBusy(true);
    setMsg("");
    try {
      await fn();
      setMsg(ok);
    } catch (e) {
      setMsg((e as { message?: string })?.message || "Thao tác thất bại.");
    } finally {
      setBusy(false);
    }
  }

  const id = userId.trim();
  return (
    <div className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest">
      <h2 className="font-semibold text-on-surface mb-3">{title}</h2>
      <div className="flex flex-wrap gap-2">
        <input
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          placeholder="User ID"
          className={`${INPUT} flex-1 min-w-[180px] font-mono`}
        />
        <select value={hubCode} onChange={(e) => setHubCode(e.target.value)} className={INPUT}>
          <option value="">Chọn kho</option>
          {hubs.map((h) => (
            <option key={h.code} value={h.code}>
              {h.code} - {h.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex gap-2 mt-3">
        <button
          disabled={busy || !id || !hubCode}
          onClick={() => run(() => onAssign(id, hubCode), "Đã gán.")}
          className={BTN}
        >
          Gán
        </button>
        <button
          disabled={busy || !id}
          onClick={() => run(() => onRemove(id), "Đã gỡ.")}
          className={BTN_GHOST}
        >
          Gỡ
        </button>
      </div>
      {msg && <p className="text-sm text-on-surface-variant mt-2">{msg}</p>}
    </div>
  );
}

export default function AdminTrackingPage() {
  const [hubs, setHubs] = useState<AdminHub[]>([]);
  const [error, setError] = useState("");
  const [orderId, setOrderId] = useState("");
  const [speed, setSpeed] = useState("600");
  const [simMsg, setSimMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setHubs(await fetchAdminHubs());
    } catch (e) {
      setError((e as { message?: string })?.message || "Không tải được danh sách kho.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function runSim() {
    const id = orderId.trim();
    if (!id) return;
    setBusy(true);
    setSimMsg("");
    try {
      const res = await simulate(id, Number(speed) || 600);
      setSimMsg(`Đã bắt đầu giả lập (tốc độ x${res.speed}).`);
    } catch (e) {
      setSimMsg((e as { message?: string })?.message || "Không giả lập được.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="p-6 sm:p-10 max-w-[1100px]">
      <h1 className="text-2xl font-bold text-on-surface mb-6">Vận chuyển</h1>
      {error && <p className="text-sm text-error mb-4">{error}</p>}

      <div className="border-2 border-deep-navy rounded-xl bg-surface-container-lowest overflow-x-auto mb-6">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-on-surface-variant border-b border-outline-variant">
              <th className="p-3">Mã</th>
              <th className="p-3">Tên kho</th>
              <th className="p-3">Loại</th>
              <th className="p-3">Quốc gia</th>
              <th className="p-3">Nhân viên</th>
            </tr>
          </thead>
          <tbody>
            {hubs.map((h) => (
              <tr key={h.code} className="border-b border-outline-variant last:border-0">
                <td className="p-3 font-mono font-bold text-deep-navy">{h.code}</td>
                <td className="p-3">{h.name}</td>
                <td className="p-3">{h.type}</td>
                <td className="p-3">{h.country ?? "VN"}</td>
                <td className="p-3 font-mono text-xs break-all">
                  {h.staff.length ? h.staff.join(", ") : "-"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid md:grid-cols-2 gap-6 mb-6">
        <AssignForm
          title="Gán nhân viên kho"
          hubs={hubs}
          onAssign={async (u, h) => {
            await assignHubStaff(u, h);
            await load();
          }}
          onRemove={async (u) => {
            await removeHubStaff(u);
            await load();
          }}
        />
        <AssignForm title="Gán shipper" hubs={hubs} onAssign={assignShipper} onRemove={removeShipper} />
      </div>

      <div className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest">
        <h2 className="font-semibold text-on-surface mb-3">Giả lập đơn</h2>
        <div className="flex flex-wrap gap-2">
          <input
            value={orderId}
            onChange={(e) => setOrderId(e.target.value)}
            placeholder="Mã đơn hàng"
            className={`${INPUT} flex-1 min-w-[220px] font-mono`}
          />
          <input
            type="number"
            min={1}
            max={3600}
            value={speed}
            onChange={(e) => setSpeed(e.target.value)}
            className={`${INPUT} w-28`}
            aria-label="Tốc độ"
          />
          <button disabled={busy || !orderId.trim()} onClick={runSim} className={BTN}>
            Giả lập
          </button>
        </div>
        {simMsg && <p className="text-sm text-on-surface-variant mt-2">{simMsg}</p>}
      </div>
    </div>
  );
}
