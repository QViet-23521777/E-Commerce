"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Send } from "lucide-react";
import { MAX_MESSAGE, type ChatMessage } from "@/lib/staffChat";
import { errorNotice } from "@/lib/dispatch";
import { noticeText, type Notice } from "@/lib/i18nKeys";
import { useWhen } from "./DriverBits";
import { FIELD, chip } from "./styles";

/** The messages of one conversation and the box to write in. Give it a `key` per conversation. */
export default function MessageBox({
  messages,
  canSend,
  closedText,
  quick = [],
  onSend,
}: {
  messages: ChatMessage[];
  canSend: boolean;
  /** Said in place of the box once nothing more can be written. */
  closedText: string;
  /** Ready-made lines; a press sends one. */
  quick?: string[];
  onSend: (text: string) => Promise<void>;
}) {
  const t = useTranslations();
  const at = useWhen();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Notice | null>(null);
  const box = useRef<HTMLUListElement>(null);
  const newest = messages.at(-1)?.id;

  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [newest]);

  async function send(value: string, typed: boolean) {
    setBusy(true);
    setError(null);
    try {
      await onSend(value);
      if (typed) setText("");
    } catch (e) {
      setError(errorNotice(e, "dispatch.chat.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ul ref={box} role="log" aria-label={t("dispatch.chat.title")} tabIndex={0} className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3 bg-background/40">
        {messages.length === 0 && <li className="py-8 text-center text-sm text-on-surface-variant">{t("dispatch.chat.empty")}</li>}
        {messages.map((m) => (
          <li key={m.id} className={`flex flex-col gap-1 ${m.mine ? "items-end" : "items-start"}`}>
            <p
              className={`max-w-[80%] px-3 py-2 rounded-xl text-sm whitespace-pre-wrap break-words ${
                m.mine ? "bg-deep-navy text-white rounded-br-sm" : "bg-surface-container border border-outline-variant text-on-surface rounded-bl-sm"
              }`}
            >
              {m.text}
            </p>
            <span className="px-1 text-[11px] text-on-surface-variant">{[m.sender, at(m.at)].filter(Boolean).join(" · ")}</span>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="px-4 py-2 text-sm text-error shrink-0">
          {noticeText(t, error)}
        </p>
      )}
      {canSend ? (
        <div className="px-3 py-2.5 border-t-2 border-deep-navy space-y-2 shrink-0">
          {quick.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {quick.map((q) => (
                <button key={q} type="button" onClick={() => void send(q, false)} disabled={busy} className={`${chip(false)} disabled:opacity-50`}>
                  {q}
                </button>
              ))}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) void send(text, true);
            }}
            className="flex gap-2"
          >
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={MAX_MESSAGE}
              placeholder={t("dispatch.chat.placeholder")}
              aria-label={t("dispatch.chat.placeholder")}
              className={FIELD}
            />
            <button
              type="submit"
              disabled={busy || !text.trim()}
              aria-label={t("dispatch.chat.send")}
              className="w-10 h-10 shrink-0 bg-deep-navy text-primary-container rounded-lg flex items-center justify-center disabled:opacity-40"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      ) : (
        <p className="px-4 py-3 border-t border-outline-variant text-sm text-on-surface-variant shrink-0">{closedText}</p>
      )}
    </>
  );
}
