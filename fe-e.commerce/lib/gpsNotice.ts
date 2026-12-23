/** Vietnamese explanation for a failed location send; `stop` means sending must end. */
export function gpsNotice(status: number | undefined): { text: string; stop: boolean } | null {
  switch (status) {
    case 409:
      return { text: "Đơn này không còn ở trạng thái đang giao, đã dừng gửi vị trí.", stop: true };
    case 403:
      return { text: "Bạn không còn được giao đơn này, đã dừng gửi vị trí.", stop: true };
    case 503:
      return { text: "Máy chủ định vị đang lỗi, vẫn đang thử gửi lại.", stop: false };
    case 422:
      return { text: "Vị trí không hợp lệ", stop: false };
    default:
      return null;
  }
}

export const GPS_RETRY_NOTICE = "Không gửi được vị trí, đang thử lại.";

/** Next banner text after a location send. Results for an order that is no longer active change nothing. */
export function nextNotice(
  prev: string | null,
  r: { status?: number; orderId: string; activeOrderId: string | null; ok?: boolean },
): string | null {
  if (r.orderId !== r.activeOrderId) return prev;
  if (r.ok) return null;
  return gpsNotice(r.status)?.text ?? GPS_RETRY_NOTICE;
}

export const GPS_RETRY_KEY = "dispatch.gps.retry";

/** Same statuses and `stop` as gpsNotice, but the notice is a message key. */
export function gpsNoticeKey(
  status: number | undefined,
): {
  key: "dispatch.gps.notDelivering" | "dispatch.gps.notAssigned" | "dispatch.gps.serverDown" | "dispatch.gps.invalid";
  stop: boolean;
} | null {
  switch (status) {
    case 409:
      return { key: "dispatch.gps.notDelivering", stop: true };
    case 403:
      return { key: "dispatch.gps.notAssigned", stop: true };
    case 503:
      return { key: "dispatch.gps.serverDown", stop: false };
    case 422:
      return { key: "dispatch.gps.invalid", stop: false };
    default:
      return null;
  }
}

/** nextNotice, returning a message key. */
export function nextNoticeKey(
  prev: string | null,
  r: { status?: number; orderId: string; activeOrderId: string | null; ok?: boolean },
): string | null {
  if (r.orderId !== r.activeOrderId) return prev;
  if (r.ok) return null;
  return gpsNoticeKey(r.status)?.key ?? GPS_RETRY_KEY;
}
