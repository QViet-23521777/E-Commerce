export const GPS_RETRY_KEY = "dispatch.gps.retry";

/** The notice for a failed location send, as a message key; `stop` means sending must end. */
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

/** Next banner key after a location send. Results for an order that is no longer active change nothing. */
export function nextNoticeKey(
  prev: string | null,
  r: { status?: number; orderId: string; activeOrderId: string | null; ok?: boolean },
): string | null {
  if (r.orderId !== r.activeOrderId) return prev;
  if (r.ok) return null;
  return gpsNoticeKey(r.status)?.key ?? GPS_RETRY_KEY;
}
