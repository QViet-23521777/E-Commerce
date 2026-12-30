"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { MAX_MESSAGE, type ChatMessage } from "@/lib/staffChat";
import { errorNotice } from "@/lib/dispatch";
import { noticeText, type Notice } from "@/lib/i18nKeys";
import { useWhen } from "./DriverBits";
import { FIELD, PRIMARY, chip } from "./styles";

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
    <div className="space-y-3">
      {messages.length === 0 ? (
        <p className="text-sm text-on-surface-variant">{t("dispatch.chat.empty")}</p>
      ) : (
        <ul ref={box} role="log" aria-label={t("dispatch.chat.title")} tabIndex={0} className="max-h-80 overflow-y-auto space-y-2 pr-1">
          {messages.map((m) => (
            <li key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[80%] rounded-xl px-3 py-2 text-sm ${m.mine ? "bg-deep-navy text-white" : "bg-ice-blue text-on-surface"}`}>
                <p className="whitespace-pre-wrap break-words">{m.text}</p>
                <p className={`mt-0.5 text-[11px] ${m.mine ? "text-white/70" : "text-on-surface-variant"}`}>
                  {[m.sender, at(m.at)].filter(Boolean).join(" · ")}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {canSend ? (
        <>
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
            <button type="submit" disabled={busy || !text.trim()} className={PRIMARY}>
              {t("dispatch.chat.send")}
            </button>
          </form>
        </>
      ) : (
        <p className="text-sm text-on-surface-variant">{closedText}</p>
      )}
      {error && (
        <p role="alert" className="text-sm text-error">
          {noticeText(t, error)}
        </p>
      )}
    </div>
  );
}
