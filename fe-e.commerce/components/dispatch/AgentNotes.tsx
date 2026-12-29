"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Bot, ChevronDown } from "lucide-react";
import { agentNoteText, isHistory, lateHint, noteCards, offDutyFor, outcomeText, type NoteCard } from "@/lib/agentNotes";
import { fetchAgentNotes, type AgentNote, type DriverCard } from "@/lib/dispatch";
import { shortOrderId } from "@/lib/hubList";
import type { HubShipment } from "@/lib/tracking";
import { useFormat } from "@/lib/useFormat";
import { CARD, PRIMARY, SECONDARY } from "./styles";
import { useDispatchRefresh } from "./useDispatchRefresh";

const SHOWN = 5;
const LINK = "inline-flex items-center gap-1 text-xs font-semibold text-deep-navy";

type Props = {
  parcels: HubShipment[];
  drivers: DriverCard[];
  busy: boolean;
  /** The parcel as the hub's own list shows it, with all its buttons. */
  renderParcel: (s: HubShipment, more: { hint?: string; extra?: ReactNode }) => ReactNode;
  onAsk: (driver: DriverCard, dispatchId?: string) => void;
  onRetry: (dispatchId: string) => void;
  /** Picks a driver; `dispatchId` is the search this replaces. */
  onAssign: (parcels: HubShipment[], dispatchId?: string) => void;
  onLog: (driver: DriverCard) => void;
};

/** What the dispatch assistant found for this hub, with the buttons to act on it. Hidden while there is nothing. */
export default function AgentNotes({ parcels, drivers, busy, renderParcel, onAsk, onRetry, onAssign, onLog }: Props) {
  const t = useTranslations();
  // Keys are picked at run time by the helpers; the test checks each one exists.
  const say = t as unknown as (key: string, values?: Record<string, string | number>) => string;
  const f = useFormat();
  const [notes, setNotes] = useState<AgentNote[]>([]);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  const load = useCallback(() => {
    fetchAgentNotes()
      .then(setNotes)
      .catch(() => {
        // An older server without the assistant, or offline: show nothing.
      });
  }, []);
  useEffect(load, [load]);
  useDispatchRefresh(load);

  const cards = noteCards(notes, parcels);
  const history = notes.filter(isHistory);
  if (cards.length === 0 && history.length === 0) return null;
  const shown = all ? cards : cards.slice(0, SHOWN);

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const toggleButton = (id: string, label: string) => (
    <button onClick={() => toggle(id)} aria-expanded={open.has(id)} className={LINK}>
      {label}
      <ChevronDown className={`w-3 h-3 transition-transform ${open.has(id) ? "rotate-180" : ""}`} />
    </button>
  );
  const line = (n: AgentNote) => {
    const { key, values } = agentNoteText(n);
    return say(key, values);
  };
  const askButtons = (list: HubShipment[], dispatchId: string | undefined, style: string) =>
    offDutyFor(list, drivers).map((d) => (
      <button key={d.userId} onClick={() => onAsk(d, dispatchId)} disabled={busy} className={style}>
        {t("dispatch.agent.askButton", { code: d.code })}
      </button>
    ));

  const loadCard = (c: NoteCard) => {
    const words = c.notes.find((n) => n.detail);
    const did = c.notes.filter((n) => n.kind !== "advice").slice(0, 3);
    const codes = c.parcels.slice(0, 3).map((s) => shortOrderId(s.orderId)).join(", ");
    return (
      <>
        <p className="font-semibold text-on-surface">
          {c.parcels.length > 3
            ? t("dispatch.agent.loadTitleMany", { count: c.parcels.length })
            : t("dispatch.agent.loadTitle", { codes })}
        </p>
        {words && (
          <p lang="vi" className="mt-1 whitespace-pre-wrap text-on-surface">
            {words.detail}
          </p>
        )}
        {did.map((n) => (
          <p key={n.id} className="mt-1 text-xs text-on-surface-variant">
            {f.time(n.createdAt)} · {line(n)}
          </p>
        ))}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {askButtons(c.parcels, c.id, PRIMARY)}
          {c.parcels[0].dispatch?.status === "waiting" && (
            <button onClick={() => onRetry(c.id)} disabled={busy} className={SECONDARY}>
              {t("dispatch.agent.retryButton")}
            </button>
          )}
          <button onClick={() => onAssign(c.parcels, c.id)} disabled={busy} className={SECONDARY}>
            {t("dispatch.agent.pickButton")}
          </button>
          {toggleButton(c.id, t("dispatch.agent.showParcels", { count: c.parcels.length }))}
        </div>
        {open.has(c.id) && parcelList(c.parcels.map((s) => renderParcel(s, {})))}
      </>
    );
  };

  const lateCard = (c: NoteCard) => (
    <>
      <p className="font-semibold text-on-surface">{t("dispatch.agent.late", { count: c.parcels.length })}</p>
      <div className="mt-1">{toggleButton(c.id, t("dispatch.agent.showParcels", { count: c.parcels.length }))}</div>
      {open.has(c.id) &&
        parcelList(
          c.parcels.map((s) => {
            const { key, values } = lateHint(s);
            const waiting = s.dispatch?.status === "waiting";
            const driver = drivers.find((d) => d.userId === s.carrier?.userId);
            return renderParcel(s, {
              hint: say(key, values),
              extra: (
                <>
                  {waiting && askButtons([s], s.dispatch!.id, PRIMARY)}
                  {driver && (
                    <button onClick={() => onLog(driver)} className={SECONDARY}>
                      {t("dispatch.agent.logButton", { code: driver.code })}
                    </button>
                  )}
                </>
              ),
            });
          }),
        )}
    </>
  );

  return (
    <section className={`${CARD} p-5`} aria-label={t("dispatch.agent.title")}>
      <h2 className="flex items-center gap-2 font-semibold text-on-surface mb-1">
        <Bot className="w-4 h-4" /> {t("dispatch.agent.title")}
      </h2>
      <p className="text-xs text-on-surface-variant mb-3">{t("dispatch.agent.intro")}</p>
      <ul className="space-y-4">
        {shown.map((c) => (
          <li key={c.id} className="text-sm border-l-4 border-primary-container pl-3">
            <span className="float-right ml-2 text-xs text-on-surface-variant">{f.time(c.notes[0].createdAt)}</span>
            {c.kind === "load" ? loadCard(c) : c.kind === "late" ? lateCard(c) : <p className="text-on-surface">{line(c.notes[0])}</p>}
          </li>
        ))}
      </ul>
      {cards.length > SHOWN && (
        <button onClick={() => setAll(!all)} className="mt-3 text-xs font-semibold text-deep-navy">
          {all ? t("dispatch.agent.fewer") : t("dispatch.agent.more", { count: cards.length - SHOWN })}
        </button>
      )}
      {history.length > 0 && (
        <details className={cards.length > 0 ? "mt-4" : ""}>
          <summary className="cursor-pointer text-sm font-semibold text-on-surface">
            {t("dispatch.agent.history", { count: history.length })}
          </summary>
          <ul className="mt-2 space-y-2">
            {history.map((n) => {
              const outcome = outcomeText(n);
              return (
                <li key={n.id} className="text-sm border-l-4 border-primary-container pl-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-on-surface">{line(n)}</span>
                    <span className="text-xs text-on-surface-variant">{f.time(n.createdAt)}</span>
                  </div>
                  {outcome && <p className="text-xs text-on-surface-variant">{say(outcome.key, outcome.values)}</p>}
                  {n.detail && toggleButton(n.id, t("dispatch.agent.reason"))}
                  {n.detail && open.has(n.id) && (
                    <p lang="vi" className="mt-1 whitespace-pre-wrap text-xs text-on-surface-variant">
                      {n.detail}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </section>
  );
}

const parcelList = (rows: ReactNode[]) => (
  <ul className="mt-2 divide-y divide-outline-variant border-2 border-deep-navy/15 rounded-lg overflow-hidden">{rows}</ul>
);
