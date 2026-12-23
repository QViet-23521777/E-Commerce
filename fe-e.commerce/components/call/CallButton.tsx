"use client";

import { Video } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallControls } from "./CallProvider";

export function CallButton({ conversationId, className = "" }: { conversationId?: string | null; className?: string }) {
  const t = useTranslations("call");
  const { call, busy } = useCallControls();
  return (
    <button
      type="button"
      aria-label={t("videoCall")}
      title={t("videoCall")}
      disabled={!conversationId || busy}
      onClick={() => conversationId && call(conversationId)}
      className={`p-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${className}`}
    >
      <Video className="w-4 h-4" />
    </button>
  );
}
