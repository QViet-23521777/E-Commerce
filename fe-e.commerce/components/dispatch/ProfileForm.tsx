"use client";

import { useState } from "react";
import { errorText, updateProfile, type DriverCard } from "@/lib/dispatch";
import { CARD, FIELD, PRIMARY } from "./styles";

/** Code, plate and vehicle: the driver keeps these current, admins and the hub see every change. */
export default function ProfileForm({ profile, onChange }: { profile: DriverCard; onChange: () => void }) {
  const [code, setCode] = useState(profile.code);
  const [plate, setPlate] = useState(profile.plate ?? "");
  const [vehicleType, setVehicleType] = useState(profile.vehicleType ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const next = {
    ...(code.trim() !== profile.code ? { code } : {}),
    ...(plate.trim() !== (profile.plate ?? "") ? { plate } : {}),
    ...(vehicleType.trim() !== (profile.vehicleType ?? "") ? { vehicleType } : {}),
  };
  const changed = Object.keys(next).length > 0;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const saved = await updateProfile(next);
      setCode(saved.code);
      setPlate(saved.plate ?? "");
      setVehicleType(saved.vehicleType ?? "");
      setMsg({ ok: true, text: "Đã lưu. Kho và admin thấy ngay thông tin mới." });
      onChange();
    } catch (err) {
      setMsg({ ok: false, text: errorText(err, "Không lưu được.") });
    } finally {
      setBusy(false);
    }
  }

  const field = (label: string, value: string, set: (v: string) => void, max: number, placeholder: string) => (
    <label className="block text-xs font-semibold text-on-surface-variant">
      {label}
      <input
        value={value}
        onChange={(e) => set(e.target.value)}
        maxLength={max}
        placeholder={placeholder}
        className={`${FIELD} mt-1 font-normal`}
      />
    </label>
  );

  return (
    <form onSubmit={save} className={`${CARD} p-5 space-y-3`}>
      <h2 className="font-semibold text-on-surface">Thông tin của tôi</h2>
      {field("Mã số", code, setCode, 20, "SP-001")}
      {field("Biển số", plate, setPlate, 20, "59X1-123.45")}
      {field("Loại xe", vehicleType, setVehicleType, 40, "Xe máy")}
      <button type="submit" disabled={busy || !changed} className={PRIMARY}>
        {busy ? "Đang lưu…" : "Lưu"}
      </button>
      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-800" : "text-error"}`}>{msg.text}</p>}
    </form>
  );
}
