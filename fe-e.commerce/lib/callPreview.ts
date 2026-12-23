// Call-summary previews. chatServices stores a fixed Vietnamese sentence as the
// conversation's lastMessage (callSummary in chat.services.ts); map it to a
// message key so the list can show it in the current language. No imports, so
// node --test can load it directly.

export type CallPreviewKey = { key: string; values?: Record<string, number> };

// Keep these byte-for-byte equal to the strings stored by the service (note "huỷ").
const FIXED: Record<string, string> = {
  "Cuộc gọi nhỡ": "call.preview.missed",
  "Cuộc gọi bị từ chối": "call.preview.rejected",
  "Cuộc gọi đã huỷ": "call.preview.cancelled",
};
const VIDEO = /^Cuộc gọi video · (\d+) (giây|phút)$/;

/** The key (root translator) for a stored call summary, or null to show the text as it is. */
export function callPreviewKey(text: string): CallPreviewKey | null {
  if (Object.hasOwn(FIXED, text)) return { key: FIXED[text] };
  const m = VIDEO.exec(text);
  if (!m) return null;
  const count = Number(m[1]);
  return { key: m[2] === "giây" ? "call.preview.videoSeconds" : "call.preview.videoMinutes", values: { count } };
}
