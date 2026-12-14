"use client";

import { useEffect, useRef, useState } from "react";
import { canSend, type LiveMessage } from "@/lib/liveState";

export default function LiveChat({
  messages,
  loggedIn,
  onSend,
  serverError,
  onClearError,
}: {
  messages: LiveMessage[];
  loggedIn: boolean;
  onSend: (text: string) => void;
  serverError: string | null;
  onClearError: () => void;
}) {
  const [text, setText] = useState("");
  const [tooFast, setTooFast] = useState(false);
  const lastSent = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const error = tooFast ? "Bạn gửi quá nhanh, chờ chút nhé" : serverError;

  // Hints fade after 2 s (or sooner, when the input changes).
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => {
      setTooFast(false);
      onClearError();
    }, 2000);
    return () => clearTimeout(t);
  }, [error, onClearError]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || !loggedIn) return;
    const now = Date.now();
    if (!canSend(lastSent.current, now)) {
      setTooFast(true);
      return;
    }
    setTooFast(false);
    lastSent.current = now;
    onSend(t);
    setText("");
  };

  return (
    <div className="flex h-full min-h-[320px] flex-col rounded-xl border-2 border-deep-navy bg-white">
      <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto p-3">
        {messages.map((m) => (
          <p key={m.id} className="text-sm break-words">
            <span className="font-bold text-deep-navy">{m.userName}: </span>
            <span className="text-on-surface">{m.text}</span>
          </p>
        ))}
      </div>
      {error && <p className="px-3 pb-1 text-xs text-red-600">{error}</p>}
      <form onSubmit={submit} className="flex gap-2 border-t-2 border-deep-navy p-2">
        <input
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setTooFast(false);
            onClearError();
          }}
          disabled={!loggedIn}
          maxLength={200}
          placeholder={loggedIn ? "Nhập tin nhắn..." : "Đăng nhập để chat"}
          className="min-w-0 flex-1 rounded-lg border border-outline-variant px-3 py-2 text-sm disabled:bg-surface-container"
        />
        <button
          type="submit"
          disabled={!loggedIn || !text.trim()}
          className="rounded-lg bg-deep-navy px-4 py-2 text-sm font-bold text-white disabled:opacity-40"
        >
          Gửi
        </button>
      </form>
    </div>
  );
}
