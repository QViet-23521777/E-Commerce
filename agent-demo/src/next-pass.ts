// AGENT TÌM BƯỚC TIẾP THEO KHI SHIPPER TỪ CHỐI. Chạy ở đầu mỗi lần "tự giao" (auto-dispatch.ts).
// Bật bằng AGENT_NEXT=1. Máy chủ kiểm tra lý do, tính các cách làm được và xếp cách tốt nhất lên đầu.
//
//   AGENT_NEXT_READ=1   AI đọc lý do shipper gõ bằng chữ (không bật thì lý do đó để nguyên, người đó không bị hỏi lại)
//   AGENT_NEXT_AI=1     AI chọn giữa các cách (không bật thì luôn lấy cách đứng đầu)
// AI hỏng nhiều lần liền thì nghỉ gọi một lúc (ai-rest.ts), chạy y như không bật AI.

import { aiRest, type AiRest } from "./ai-rest.js";
import { callServer } from "./server.js";
import type { NextChoice, NextJob, NextKind, NextOption, chooseNext, readText } from "./next-graph.js";

export type Call = <T>(method: "GET" | "POST", path: string, body?: unknown) => Promise<{ ok: boolean; status: number; data?: T; message?: string }>;
type Deps = { read?: typeof readText; choose?: typeof chooseNext; canRead?: boolean; canChoose?: boolean; rest?: AiRest };

/** Chỉ nạp LangGraph khi thật sự hỏi AI. */
const graph = () => import("./next-graph.js");
/** Vòng "tự giao" đang đợi: mỗi lần chỉ hỏi AI chừng này câu, phần còn lại để lần sau. */
const MAX_AI_PER_PASS = 3;

export const nextOn = (): boolean => process.env.AGENT_NEXT === "1";

/** Lời ghi cho kho khi code tự chọn. */
export const detailOf = (o: NextOption): string => {
  const left = o.left ? ` Còn ${o.left} kiện chưa có ai nhận.` : "";
  switch (o.kind) {
    case "areas": if (o.loads.length === 1) return `Đơn nằm rải nhiều hướng nên tách ${o.loads[0].count} kiện cùng hướng đi trước.${left}`;
      return `Đơn nằm rải nhiều hướng nên chia thành ${o.loads.length} chuyến, mỗi chuyến một hướng.${left}`;
    case "smaller": return `Chia lại theo số kiện shipper nhận được: ${o.loads.map((l) => l.count).join(", ")} kiện.${left}`;
    case "wait": return `Chờ ${o.waitMin} phút cho shipper đã hẹn.`;
    case "borrow": return `Chưa ai của kho nhận nên mời ${o.lenders} shipper rảnh của kho gần đây.`;
  }
};

/** Lượt đang do bước tiếp theo lo: còn cách để làm, hoặc đang chờ người đã hẹn. */
export async function takenByNext(get: () => Promise<{ data?: { jobs: NextJob[]; resting?: string[] } }> = () => callServer("GET", "/next")): Promise<Set<string>> {
  try {
    const { data } = await get();
    return new Set([...(data?.jobs ?? []).filter((j) => j.options.length > 0).map((j) => j.dispatchId), ...(data?.resting ?? [])]);
  } catch {
    return new Set(); // không hỏi được thì cứ xử lý như trước
  }
}

export async function nextPass(call: Call, deps: Deps = {}): Promise<number> {
  const rest = deps.rest ?? aiRest;
  const wantRead = deps.canRead ?? process.env.AGENT_NEXT_READ === "1";
  const wantChoose = deps.canChoose ?? process.env.AGENT_NEXT_AI === "1";
  // Hỏi lại mỗi lần dùng: AI có thể hỏng ngay giữa chừng.
  const canRead = () => wantRead && !rest.resting();
  const canChoose = () => wantChoose && !rest.resting();
  const jobs = async () => {
    const r = await call<{ jobs: NextJob[] }>("GET", "/next");
    if (!r.ok || !r.data) throw new Error(`máy chủ trả ${r.status} ${r.message ?? ""}`);
    return r.data.jobs;
  };
  let list = await jobs();
  let asked = 0;

  const unreadAll = list.flatMap((j) => j.unread.map((u) => ({ ...u, count: j.count })));
  if (canRead() && unreadAll.length > 0) {
    for (const u of unreadAll.slice(0, MAX_AI_PER_PASS)) {
      if (!canRead()) break;
      asked++;
      const fails = rest.fails;
      const reading = await (deps.read ?? (await graph()).readText)(u.text, u.count);
      // AI không trả lời thì giữ câu đó lại, lát nữa đọc.
      if (!reading && rest.fails > fails) continue;
      // Không hiểu cũng báo lại, để không hỏi AI mãi một câu.
      await call("POST", `/offers/${u.offerId}/reading`, reading ?? { reason: null });
    }
    list = await jobs();
  }

  let done = 0;
  for (const job of list) {
    // Còn câu chưa đọc thì đợi đọc xong, kẻo chọn khi chưa biết lý do.
    if (job.options.length === 0 || (canRead() && job.unread.length > 0)) continue;
    const pick: NextChoice =
      canChoose() && asked < MAX_AI_PER_PASS && job.options.length > 1
        ? await (deps.choose ?? (await graph()).chooseNext)(job)
        : { kind: job.options[0].kind, reason: null, askedAI: false, fromAI: false };
    if (pick.askedAI) asked++;
    const option = job.options.find((o) => o.kind === pick.kind)!;
    const detail = pick.reason ?? detailOf(option);
    const r = await call<{ done: NextKind }>("POST", `/dispatches/${job.dispatchId}/next`, { kind: pick.kind, detail });
    if (r.ok) {
      done++;
      console.log(`🧭 ${job.count} kiện bị từ chối → ${detail}${pick.fromAI ? " (AI chọn)" : ""}`);
    } else if (r.status !== 409) {
      // 409: tình hình vừa đổi, lần sau xem lại.
      console.log(`⚠️  Chưa làm được bước tiếp theo: ${r.status} ${r.message ?? ""}`);
    }
  }
  return done;
}
