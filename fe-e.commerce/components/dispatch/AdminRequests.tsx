"use client";

import { useState } from "react";
import { approveRequest, errorText, rejectRequest, type ChangeRequest } from "@/lib/dispatch";
import { when } from "./DriverBits";
import { useRequestText } from "./RequestForm";
import { CARD, FIELD, PRIMARY, SECONDARY } from "./styles";

function RequestRow({ request: r, onDone }: { request: ChangeRequest; onDone: () => void }) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestText = useRequestText();

  async function decide(work: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await work();
      onDone();
    } catch (e) {
      setError(errorText(e, "Không xử lý được yêu cầu."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-on-surface">
            <span className="font-mono text-deep-navy">{r.driverCode || "Đã rời kho"}</span>{" "}
            <span className="capitalize">{r.name ?? ""}</span>
            {r.hubName ? ` · ${r.hubName}` : ""}
          </p>
          <p className="text-sm text-on-surface mt-0.5">{requestText(r)}</p>
          <p className="text-sm text-on-surface-variant mt-1 break-words">Lý do: {r.reason}</p>
          <p className="text-xs text-on-surface-variant mt-1">{when(r.createdAt)}</p>
        </div>
        {!rejecting && (
          <div className="flex gap-2">
            <button onClick={() => setRejecting(true)} disabled={busy} className={SECONDARY}>
              Từ chối
            </button>
            <button onClick={() => void decide(() => approveRequest(r.id))} disabled={busy} className={PRIMARY}>
              Duyệt
            </button>
          </div>
        )}
      </div>
      {rejecting && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void decide(() => rejectRequest(r.id, note));
          }}
          className="flex flex-wrap gap-2 mt-3"
        >
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            placeholder="Lý do từ chối, người chở sẽ đọc được"
            aria-label="Lý do từ chối"
            autoFocus
            className={`${FIELD} flex-1 min-w-[220px]`}
          />
          <button type="button" onClick={() => setRejecting(false)} disabled={busy} className={SECONDARY}>
            Thôi
          </button>
          <button type="submit" disabled={busy || !note.trim()} className={PRIMARY}>
            Gửi từ chối
          </button>
        </form>
      )}
      {error && <p className="text-sm text-error mt-2">{error}</p>}
    </li>
  );
}

/** Drivers asking for another kind or capacity. Shown only when someone waits. */
export default function AdminRequests({ requests, onDone }: { requests: ChangeRequest[]; onDone: () => void }) {
  if (requests.length === 0) return null;
  return (
    <section className={CARD}>
      <h2 className="p-5 border-b border-outline-variant font-semibold text-on-surface">
        Yêu cầu chờ duyệt ({requests.length})
      </h2>
      <ul className="divide-y divide-outline-variant">
        {requests.map((r) => (
          <RequestRow key={r.id} request={r} onDone={onDone} />
        ))}
      </ul>
    </section>
  );
}
