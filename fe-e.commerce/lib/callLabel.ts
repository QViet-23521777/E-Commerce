/** Same copy as chat-service `callSummary`; keep the two in sync. */
export function callMessageLabel(status: string, durationSec: number | null): string {
  switch (status) {
    case "missed":
      return "Cuộc gọi nhỡ";
    case "rejected":
      return "Cuộc gọi bị từ chối";
    case "cancelled":
      return "Cuộc gọi đã huỷ";
    default: {
      const s = Math.max(0, durationSec ?? 0);
      return s < 60 ? `Cuộc gọi video · ${s} giây` : `Cuộc gọi video · ${Math.floor(s / 60)} phút`;
    }
  }
}
