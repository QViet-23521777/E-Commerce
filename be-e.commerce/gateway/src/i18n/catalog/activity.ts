import type { CatalogEntry } from "../translate";

/** activityServices. The service writes Vietnamese, so `vi` is the original wording. */
export const ACTIVITY_CATALOG: readonly CatalogEntry[] = [
  { key: "activity.addFailed", vi: "Không ghi nhận được hoạt động", en: "Couldn't record the activity", also: ["Lỗi khi thêm activity"] },
  { key: "activity.flushFailed", vi: "Không đẩy được hàng đợi hoạt động", en: "Couldn't flush the activity queue", also: ["Lỗi khi flush activity"] },
  { key: "activity.queueStatusFailed", vi: "Không tải được trạng thái hàng đợi", en: "Couldn't load the queue status", also: ["Lỗi khi lấy queue status"] },
  { key: "activity.historyFailed", vi: "Không tải được lịch sử hoạt động", en: "Couldn't load the activity history", also: ["Lỗi khi lấy lịch sử activity"] },
  { key: "activity.recentFailed", vi: "Không tải được hoạt động gần đây", en: "Couldn't load recent activity", also: ["Lỗi khi lấy recent activities"] },
  { key: "activity.alsoBoughtFailed", vi: "Lỗi khi lấy sản phẩm mua kèm", en: "Couldn't load frequently bought together products" },
  { key: "activity.deleteFailed", vi: "Không xóa được hoạt động", en: "Couldn't delete the activity", also: ["Lỗi khi xóa activity"] },
  { key: "activity.signalsFailed", vi: "Lỗi khi lấy tín hiệu", en: "Couldn't load the activity signals" },
  { key: "activity.historyEraseFailed", vi: "Lỗi khi xóa lịch sử", en: "Couldn't erase the history", also: ["Lỗi khi xoá lịch sử"] },
  { key: "activity.fieldMissing", vi: "Thiếu loại hoạt động (view, buy, search hoặc click)", en: "The activity type is missing (view, buy, search or click)", also: ["Thiếu field activity (view | buy | search | click)"] },
  { key: "activity.queueFull", vi: "Hàng đợi đã đầy (20 mục), vui lòng đẩy hàng đợi trước", en: "The queue is full (20 events), please flush it first", also: ["Queue đã đầy 20 events, vui lòng flush trước"] },
  { key: "activity.queued", vi: "Đã thêm vào hàng đợi", en: "Added to the queue", also: ["Đã thêm vào queue"] },
  { key: "activity.queueEmpty", vi: "Hàng đợi đang trống", en: "The queue is empty", also: ["Queue đang trống"] },
  { key: "activity.flushed", vi: "Đã đẩy {count} mục", en: "Flushed {count} events", also: ["Đã flush {count} events"] },
  { key: "activity.cleared", vi: "Đã xóa {count} mục khỏi hàng đợi", en: "Removed {count} events from the queue", also: ["Đã xóa {count} events khỏi queue"] },
];
