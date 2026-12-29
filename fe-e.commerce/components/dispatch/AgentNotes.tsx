"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Bot, ChevronDown } from "lucide-react";
import { agentNoteText, isHistory, outcomeText } from "@/lib/agentNotes";
import { fetchAgentNotes, type AgentNote } from "@/lib/dispatch";
import { useFormat } from "@/lib/useFormat";
import { CARD } from "./styles";
import { useDispatchRefresh } from "./useDispatchRefresh";

const SHOWN = 5;

/** What the dispatch assistant did for this hub lately, newest first. Hidden while there is nothing. */
export default function AgentNotes() {
  const t = useTranslations();
  // Keys are picked at run time by agentNoteText; the test checks each one exists.
  const say = t as unknown as (key: string, values?: Record<string, string | number>) => string;
  const f = useFormat();
  const [notes, setNotes] = useState<AgentNote[]>([]);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    fetchAgentNotes()
      .then(setNotes)
      .catch(() => {
        // An older server without the assistant, or offline: show nothing.
      });
  }, []);
  useEffect(load, [load]);
  useDispatchRefresh(load);

  if (notes.length === 0) return null;
  const advice = notes.filter((n) => !isHistory(n));
  const history = notes.filter(isHistory);
  const shown = all ? advice : advice.slice(0, SHOWN);

  const row = (n: AgentNote) => {
    const { key, values } = agentNoteText(n);
    const outcome = outcomeText(n);
    return (
      <li key={n.id} className="text-sm border-l-4 border-primary-container pl-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-on-surface">{say(key, values)}</span>
          <span className="text-xs text-on-surface-variant">{f.time(n.createdAt)}</span>
        </div>
        {outcome && <p className="text-xs text-on-surface-variant">{say(outcome.key, outcome.values)}</p>}
        {n.detail && (
          <>
            <button
              onClick={() => setOpen(open === n.id ? null : n.id)}
              aria-expanded={open === n.id}
              className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-deep-navy"
            >
              {isHistory(n) ? t("dispatch.agent.reason") : t("dispatch.agent.why")}
              <ChevronDown className={`w-3 h-3 transition-transform ${open === n.id ? "rotate-180" : ""}`} />
            </button>
            {open === n.id && (
              <pre lang="vi" className="mt-1 whitespace-pre-wrap font-sans text-xs text-on-surface-variant">
                {n.detail}
              </pre>
            )}
          </>
        )}
      </li>
    );
  };

  return (
    <section className={`${CARD} p-5`} aria-label={t("dispatch.agent.title")}>
      <h2 className="flex items-center gap-2 font-semibold text-on-surface mb-1">
        <Bot className="w-4 h-4" /> {t("dispatch.agent.title")}
      </h2>
      <p className="text-xs text-on-surface-variant mb-3">{t("dispatch.agent.intro")}</p>
      <ul className="space-y-2">{shown.map(row)}</ul>
      {advice.length > SHOWN && (
        <button onClick={() => setAll(!all)} className="mt-3 text-xs font-semibold text-deep-navy">
          {all ? t("dispatch.agent.fewer") : t("dispatch.agent.more", { count: advice.length - SHOWN })}
        </button>
      )}
      {history.length > 0 && (
        <details className={advice.length > 0 ? "mt-4" : ""}>
          <summary className="cursor-pointer text-sm font-semibold text-on-surface">
            {t("dispatch.agent.history", { count: history.length })}
          </summary>
          <ul className="mt-2 space-y-2">{history.map(row)}</ul>
        </details>
      )}
    </section>
  );
}
