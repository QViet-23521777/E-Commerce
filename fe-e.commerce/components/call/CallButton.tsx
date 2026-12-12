"use client";

import { Video } from "lucide-react";
import { useCallControls } from "./CallProvider";

export function CallButton({ conversationId, className = "" }: { conversationId?: string | null; className?: string }) {
  const { call, busy } = useCallControls();
  return (
    <button
      type="button"
      aria-label="Cuộc gọi video"
      title="Cuộc gọi video"
      disabled={!conversationId || busy}
      onClick={() => conversationId && call(conversationId)}
      className={`p-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${className}`}
    >
      <Video className="w-4 h-4" />
    </button>
  );
}
