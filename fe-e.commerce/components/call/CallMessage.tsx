"use client";

import { PhoneMissed, Video } from "lucide-react";
import { callMessageLabel, type ChatMessage, type ChatPerspective } from "@/lib/chat";
import { useCallControls } from "./CallProvider";

export function CallMessage({
  message,
  perspective,
  onCallBack,
}: {
  message: ChatMessage;
  perspective: ChatPerspective;
  onCallBack: () => void;
}) {
  const { busy } = useCallControls();
  const status = message.call?.status ?? "ended";
  const label = callMessageLabel(status, message.call?.durationSec ?? null);
  // senderRole is the caller's side, so the viewer is the callee when it differs.
  const missedForMe = status === "missed" && message.senderRole !== perspective;
  const Icon = missedForMe ? PhoneMissed : Video;
  return (
    <div className="flex justify-center">
      <div
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-[11px] ${
          missedForMe
            ? "border-red-300 bg-red-50 text-red-600"
            : "border-outline-variant bg-surface-container text-on-surface-variant"
        }`}
      >
        <Icon className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
        <button
          type="button"
          onClick={onCallBack}
          disabled={busy}
          className="font-bold underline underline-offset-2 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Gọi lại
        </button>
      </div>
    </div>
  );
}
