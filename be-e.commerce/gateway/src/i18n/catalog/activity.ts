import type { CatalogEntry } from "../translate";

/** activityServices. The service writes Vietnamese, so `vi` is the original wording. */
export const ACTIVITY_CATALOG: readonly CatalogEntry[] = [
  { key: "activity.addFailed", vi: "Lỗi khi thêm activity", en: "Couldn't record the activity" },
  { key: "activity.flushFailed", vi: "Lỗi khi flush activity", en: "Couldn't flush the activity queue" },
  { key: "activity.queueStatusFailed", vi: "Lỗi khi lấy queue status", en: "Couldn't load the queue status" },
  { key: "activity.historyFailed", vi: "Lỗi khi lấy lịch sử activity", en: "Couldn't load the activity history" },
  { key: "activity.recentFailed", vi: "Lỗi khi lấy recent activities", en: "Couldn't load recent activity" },
  { key: "activity.alsoBoughtFailed", vi: "Lỗi khi lấy sản phẩm mua kèm", en: "Couldn't load frequently bought together products" },
  { key: "activity.deleteFailed", vi: "Lỗi khi xóa activity", en: "Couldn't delete the activity" },
  { key: "activity.signalsFailed", vi: "Lỗi khi lấy tín hiệu", en: "Couldn't load the activity signals" },
  { key: "activity.historyEraseFailed", vi: "Lỗi khi xoá lịch sử", en: "Couldn't erase the history" },
  { key: "activity.fieldMissing", vi: "Thiếu field activity (view | buy | search | click)", en: "The activity field is missing (view | buy | search | click)" },
  { key: "activity.queueFull", vi: "Queue đã đầy 20 events, vui lòng flush trước", en: "The queue is full (20 events), please flush it first" },
  { key: "activity.queued", vi: "Đã thêm vào queue", en: "Added to the queue" },
  { key: "activity.queueEmpty", vi: "Queue đang trống", en: "The queue is empty" },
  { key: "activity.flushed", vi: "Đã flush {count} events", en: "Flushed {count} events" },
  { key: "activity.cleared", vi: "Đã xóa {count} events khỏi queue", en: "Removed {count} events from the queue" },
];
