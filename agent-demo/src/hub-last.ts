// KHO LÀ BƯỚC CUỐI CÙNG. Agent vừa tự làm một việc (mời lại, nhắn người chở) thì chờ xem có kết quả không,
// quá 15 phút vẫn kẹt và không còn việc gì để làm thì mới nhắn cho người ở kho quyết định.

const WAIT_MS = 15 * 60_000;

export class HubLast {
  private lastAct = new Map<string, number>();
  constructor(private now: () => number = Date.now) {}

  /** `asking`: hệ thống còn đang hỏi từng người, chưa phải hết cách. */
  shouldTell(id: string, done: { acted: boolean; retryLater: boolean }, asking: boolean): boolean {
    if (done.acted) this.lastAct.set(id, this.now());
    if (done.acted || done.retryLater || asking) return false;
    return this.now() - (this.lastAct.get(id) ?? -Infinity) >= WAIT_MS;
  }
  forget = (id: string) => void this.lastAct.delete(id);
}
