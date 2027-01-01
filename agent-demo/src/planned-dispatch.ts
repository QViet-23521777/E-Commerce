// GIAO ĐƠN THEO PHƯƠNG ÁN MÁY CHỦ TÍNH. Bật bằng AGENT_PLANNER=1, cho AI chọn bằng AGENT_PLANNER_AI=1.
// Máy chủ giữ địa chỉ thật và tính; ở đây chỉ chọn và gửi đi.

import { aiRest } from "./ai-rest.js";
import type { Job, Load } from "./choose-graph.js";
import { callServer } from "./server.js";

/**
 * Chưa ai còn chỗ thì để kiện trong hàng chờ: có người về là tính lại, ngắn đường hơn gán sẵn.
 * Quá chừng này thì giao theo cách cũ, để kho thấy lượt đang chờ. Thiếu người thì agent dự báo vẫn báo kho.
 */
const LATER_MS = 2 * 60 * 60_000;
const AI_PER_PASS_MS = 30_000;
const MAX_LOADS = 40;
const HOUR = 3_600_000;

const firstSeen = new Map<string, number>();
let asked: number[] = [];

export const plannerOn = (): boolean => process.env.AGENT_PLANNER === "1";
const aiOn = () => process.env.AGENT_PLANNER_AI === "1" && !aiRest.resting();
const perHour = () => (Number(process.env.AGENT_PLANNER_AI_PER_HOUR) >= 0 && process.env.AGENT_PLANNER_AI_PER_HOUR ? Number(process.env.AGENT_PLANNER_AI_PER_HOUR) : 20);

const isJob = (j: Job) => typeof j?.hubId === "string" && Array.isArray(j.options) && Array.isArray(j.rest) && Array.isArray(j.later);

export const fetchJobs = async (): Promise<Job[]> => {
  const r = await callServer<{ jobs: Job[] }>("GET", "/plans");
  if (!r.ok || !Array.isArray(r.data?.jobs) || !r.data.jobs.every(isJob)) throw new Error(`máy chủ trả ${r.status} ${r.message ?? ""}`);
  return r.data.jobs;
};

const wordsFor = (job: Job, l: Load, reason: string | null) => {
  const who = l.driverCode ?? "Người chở này";
  const n = l.orderIds.length;
  const what =
    job.legKind === "last_mile"
      ? n > 1
        ? `${n} kiện đi chung một chuyến, thêm khoảng ${l.km} km. ${who} tiện đường nhất.`
        : `Kiện sẵn sàng nên giao ngay. ${who} tiện đường nhất, thêm khoảng ${l.km} km.`
      : `${n > 1 ? `${n} kiện cùng nơi đến nên đi chung` : "Kiện sẵn sàng nên giao ngay"}. ${who} còn đủ chỗ.`;
  return reason ? `${what} ${reason}` : what;
};

type Pass = { sent: number; /** Kiện cần giao theo cách cũ. */ oldWay: string[]; /** Kiện không gửi được, nên chờ. */ refused: string[] };

/** Một lần: xem phương án, chọn, gửi. Ném lỗi nếu máy chủ không cho phương án, để nơi gọi dùng cách cũ. */
export async function plannedPass(resting: (orderId: string) => boolean): Promise<Pass> {
  const jobs = await fetchJobs();
  const now = Date.now();
  const out: Pass = { sent: 0, oldWay: [], refused: [] };

  const waiting = new Set(jobs.flatMap((j) => j.later));
  for (const id of firstSeen.keys()) if (!waiting.has(id)) firstSeen.delete(id);
  for (const id of waiting) if (!firstSeen.has(id)) firstSeen.set(id, now);
  out.oldWay = [...jobs.flatMap((j) => j.rest), ...[...waiting].filter((id) => now - firstSeen.get(id)! >= LATER_MS)];

  const taken = new Set<string>();
  let loads = 0;
  let aiMs = 0;
  // Phương án rõ ràng đi trước, để không phải đợi AI nghĩ cho kho khác.
  for (const job of [...jobs].sort((a, b) => Number(b.clear) - Number(a.clear))) {
    if (job.options.length === 0) continue;
    asked = asked.filter((t) => now - t < HOUR);
    let pick = { index: 0, reason: null as string | null };
    if (!job.clear && job.options.length > 1 && aiOn() && asked.length < perHour() && aiMs < AI_PER_PASS_MS) {
      const { chooseOption } = await import("./choose-graph.js");
      const t = Date.now();
      asked.push(t);
      const c = await chooseOption(job, { budgetMs: Math.min(20_000, AI_PER_PASS_MS - aiMs) });
      aiMs += Date.now() - t;
      pick = c;
      console.log(`🧭 ${job.hubName}: ${job.options.length} phương án gần bằng nhau, ${c.fromAI ? `AI chọn ${"ABCD"[c.index]}` : "AI không trả lời được, dùng phương án đứng đầu"}.`);
    }
    for (const l of job.options[pick.index].loads) {
      if (loads >= MAX_LOADS) break;
      if (taken.has(l.driverId) || l.orderIds.some(resting)) continue; // lần sau tính lại
      loads++;
      const detail = wordsFor(job, l, pick.reason);
      const res = await callServer<{ status: string; offeredTo: string | null }>("POST", "/dispatches", {
        hubId: job.hubId, orderIds: l.orderIds, preferredDriverId: l.driverId, detail,
      });
      if (res.ok) {
        out.sent++;
        taken.add(res.data?.offeredTo ?? l.driverId);
        console.log(`🚚 Tự giao ${l.orderIds.length} kiện. ${detail}`);
      } else {
        // 409: tình hình vừa đổi, lần sau máy chủ tính lại. Lỗi khác thì chờ rồi mới thử.
        if (res.status !== 409) out.refused.push(...l.orderIds);
        console.log(`⚠️  Chưa tự giao được ${l.orderIds.length} kiện: ${res.status} ${res.message ?? ""}`);
      }
    }
  }
  return out;
}

/** Chỉ dùng khi kiểm tra. */
export const resetPlanned = () => {
  firstSeen.clear();
  asked = [];
};
