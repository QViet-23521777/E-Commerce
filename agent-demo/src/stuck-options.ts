// CÁC CÁCH XỬ LÝ MỘT LƯỢT KẸT, do CODE tính ra. Cách nào có trong danh sách cũng làm được và đúng luật.
// AI chỉ chọn một chữ cái. Không chọn, hoặc chọn sai, thì code dùng cách đứng đầu.

import { planFor, type Plan } from "./actions.js";
import type { Dispatch } from "./data.js";
import { callServer } from "./server.js";

export type Split = { loads: { orderIds: string[]; driverId: string; driverCode: string | null }[]; left: string[] };
export type Action = "split" | "retry" | "wait";
export type StuckOption = { key: string; action: Action; text: string; split?: Split };

/** Hỏi máy chủ có chia nhỏ được không. Lỗi thì coi như không, các cách khác vẫn dùng được. */
export const askSplit = async (d: Dispatch): Promise<Split | null> => {
  try {
    const r = await callServer<Split | null>("GET", `/dispatches/${d.id}/split`);
    return r.ok ? (r.data ?? null) : null;
  } catch {
    return null;
  }
};

export const optionsFrom = (plan: Plan, split: Split | null): StuckOption[] => {
  const found: Omit<StuckOption, "key">[] = [];
  // Còn dư kiện thì phần dư vẫn kẹt, nên chỉ chia khi chở được hết.
  if (split && split.left.length === 0 && split.loads.length > 1) {
    const parts = split.loads.map((l) => `${l.driverCode ?? "một người chở"} chở ${l.orderIds.length} kiện`).join(", ");
    found.push({ action: "split", text: `Chia thành ${split.loads.length} chuyến nhỏ: ${parts}.`, split });
  }
  if (plan.retry) found.push({ action: "retry", text: `Mời lại từ đầu, vì ${plan.retry.because.map((x) => x.code).join(", ")} đã lỡ lời mời mà giờ chở được.` });
  const asked = plan.ask.map((x) => x.code).join(", ");
  found.push({ action: "wait", text: asked ? `Giữ nguyên và nhắn ${asked} bật nhận việc.` : "Giữ nguyên, chờ có người rảnh hoặc kho tìm thêm người." });
  return found.map((o, i) => ({ key: "ABC"[i], ...o }));
};

export const stuckOptions = async (d: Dispatch): Promise<StuckOption[]> => optionsFrom(planFor(d), await askSplit(d));
