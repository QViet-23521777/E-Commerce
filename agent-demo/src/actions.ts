// AGENT TỰ LÀM, không chỉ đề xuất.
//
// Code tính ra các cách hợp luật (stuck-options.ts). Bật AGENT_BRAIN=langgraph + AGENT_PLANNER thì AI chọn một cách
// và agent làm luôn; AI hỏng thì code lấy cách đứng đầu. Nhắn cho kho là việc CUỐI CÙNG, khi không còn tự làm được gì.
//
// Agent được làm đúng 3 việc, qua đường riêng của tracking-service (khoá AGENT_SECRET):
//   1. "Gửi lại từ đầu" khi có người chở được mà đã LỠ lời mời (để hết giờ, không phải từ chối)
//   2. Nhắn người chở đủ chỗ nhưng đang tắt "Nhận việc": họ thấy lời mời trên trang /shipper
//      và TỰ bấm "Bật nhận việc". Agent không bao giờ bật hộ hay nhận đơn thay ai.
//   3. Hết cách mới nhắn kho: nên làm gì, hoặc cần thêm loại người chở nào
//
// Máy chủ còn tự chặn thêm: mỗi lượt tối đa 2 lần gửi lại, cách nhau 10 phút;
// mỗi người chở bị nhắn tối đa 1 lần/lượt và 3 lần/giờ. Agent có lỗi cũng không spam được ai.

import { withNames } from "./checks.js";
import { drivers, hubs, offers, type Dispatch, type Driver } from "./data.js";
import type { StuckOption } from "./stuck-options.js";
import { kmTo } from "./tools.js";

const URL_BASE = process.env.TRACKING_AGENT_URL; // ví dụ http://tracking-service:3011
const SECRET = process.env.AGENT_SECRET;
const MAX_ASK = 2;
/** Shipper chở tối đa chừng này; lượt lớn hơn cần xe tải. Chỉ dùng để nói kho cần gì. */
const SHIPPER_MAX = 30;

export const canAct = (): boolean => Boolean(URL_BASE && SECRET);

export type Plan = {
  retry: { because: Driver[] } | null;
  ask: Driver[];
  needsMore: { needKind: "shipper" | "truck"; minFree: number } | null;
};

/** Theo luật thật (rules.ts mayCarry): có bao giờ người này chở được lượt này không. */
const mayCarry = (d: Dispatch, x: Driver) =>
  d.legKind === "last_mile"
    ? x.hubCode === d.hubCode && x.kind === "shipper"
    : x.hubCode === d.hubCode || (d.toHubCode !== null && x.headingTo === d.toHubCode);

const answersOf = (d: Dispatch, x: Driver) =>
  offers.filter((o) => o.dispatchId === d.id && o.driverId === x.userId && o.status !== "cancelled");

/** Quyết định bằng code. Không gọi AI, không ghi gì. */
export const planFor = (d: Dispatch): Plan => {
  const fits = drivers.filter((x) => mayCarry(d, x) && x.capacity - x.held >= d.size);
  const near = (a: Driver, b: Driver) => (kmTo(a, d.hubCode) ?? 999) - (kmTo(b, d.hubCode) ?? 999);

  // Đang bật, đủ chỗ, và lần này chỉ "để hết giờ" (lỡ), chưa từng nói không.
  const missed = fits.filter((x) => {
    const a = answersOf(d, x);
    return x.onDuty && a.length > 0 && a.every((o) => o.status === "expired");
  });
  const declined = (x: Driver) => answersOf(d, x).some((o) => o.status === "declined");
  const ask = fits.filter((x) => !x.onDuty && !declined(x)).sort(near).slice(0, MAX_ASK);
  const anyone = fits.some((x) => !declined(x));

  return {
    retry: d.status === "waiting" && missed.length > 0 ? { because: missed } : null,
    ask,
    needsMore: anyone
      ? null
      : { needKind: d.legKind === "last_mile" || d.size <= SHIPPER_MAX ? "shipper" : "truck", minFree: d.size },
  };
};

export const describePlan = (p: Plan): string[] => {
  const lines: string[] = [];
  if (p.retry) lines.push(`🔁 Gửi lại từ đầu, vì ${p.retry.because.map((x) => x.code).join(", ")} đã lỡ lời mời mà giờ chở được`);
  for (const x of p.ask) lines.push(`📨 Nhắn ${x.code} bật "Nhận việc"`);
  if (p.needsMore) lines.push(`📣 Không ai của kho chở được: cần thêm ít nhất 1 ${p.needsMore.needKind === "truck" ? "xe tải" : "shipper"} còn trống từ ${p.needsMore.minFree} chỗ`);
  if (lines.length === 0) lines.push("— Không có việc gì agent tự làm được.");
  return lines;
};

type Reply = { ok: boolean; status: number; data: unknown; message?: string };

async function post(path: string, body: unknown): Promise<Reply> {
  const res = await fetch(`${URL_BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-agent-secret": SECRET! },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => ({}))) as { data?: unknown; message?: string };
  return { ok: res.ok, status: res.status, data: json.data, message: json.message };
}

const saved = (r: Reply) => r.ok && (r.data as { saved?: boolean } | null)?.saved !== false;

/** `retryLater`: muốn gửi lại nhưng máy chủ bảo còn sớm, lần sau thử lại. `acted`: lần này đã tự làm được một việc. */
export type CarryOutResult = { retryLater: boolean; acted: boolean };

/** Lượt đã được gửi lại bao nhiêu lần thì thôi (máy chủ cũng chặn ở đúng số này). */
const MAX_RETRIES = 2;

const noteTo = (d: Dispatch, hubId: string) => (body: Record<string, unknown>) => post("/internal/agent/notes", { hubId, dispatchId: d.id, ...body });
const run = async (label: string, call: () => Promise<Reply>): Promise<Reply | null> => {
  try {
    const r = await call();
    if (!r.ok && r.status !== 429) console.log(`   ⚠️  ${label}: máy chủ trả ${r.status} ${r.message ?? ""}`);
    return r;
  } catch (err) {
    console.log(`   ⚠️  ${label}: không gọi được tracking-service (${(err as Error).message})`);
    return null;
  }
};

/** Bước cuối cùng: agent hết cách, nhờ kho quyết định. Trả về false nếu chưa nhắn được. */
export async function tellHub(d: Dispatch, plan: Plan, advice: string): Promise<boolean> {
  const hubId = hubs.find((h) => h.code === d.hubCode)?.id;
  if (!canAct() || !hubId) return false;
  const note = noteTo(d, hubId);
  if (plan.needsMore) {
    const r = await run("Báo kho cần thêm người", () => note({ kind: "needs_more", data: { ...plan.needsMore, count: d.size } }));
    if (r && saved(r)) console.log("   📣 Hết cách tự làm: đã báo kho cần thêm người chở.");
  }
  const r = await run("Gửi đề xuất cho kho", () => note({ kind: "advice", detail: withNames(advice).slice(0, 2000) }));
  if (r && saved(r)) console.log("   📣 Hết cách tự làm: đã gửi đề xuất lên trang /hub của kho.");
  return r?.ok === true;
}

/** Làm theo kế hoạch. Không nhắn kho phải làm gì: việc đó ở tellHub. `advice` = lời giải thích của AI (hoặc theo luật). */
export async function carryOut(d: Dispatch, plan: Plan, advice: string, chosen?: StuckOption): Promise<CarryOutResult> {
  const result: CarryOutResult = { retryLater: false, acted: false };
  if (!canAct()) {
    console.log("   (Chưa có TRACKING_AGENT_URL + AGENT_SECRET trong .env: agent chỉ đề xuất, không tự làm.)");
    return result;
  }
  const hubId = hubs.find((h) => h.code === d.hubCode)?.id;
  if (!hubId) {
    console.log(`   ⚠️  Không biết mã kho ${d.hubCode}, bỏ qua.`);
    return result;
  }
  const note = noteTo(d, hubId);

  if (chosen?.split) {
    const loads = chosen.split.loads.map((l) => ({ orderIds: l.orderIds, preferredDriverId: l.driverId }));
    const r = await run("Chia nhỏ", () => post(`/internal/agent/dispatches/${d.id}/split`, { loads, detail: withNames(advice).slice(0, 500) }));
    if (r?.ok) {
      console.log(`   ✅ Đã chia thành ${loads.length} chuyến nhỏ và mời từng người.`);
      result.acted = true;
      return result; // lượt cũ đã đóng: không nhắn ai, không báo thiếu người nữa
    }
    result.retryLater = true;
  }
  if (chosen && chosen.action !== "retry") plan = { ...plan, retry: null };

  if (plan.retry) {
    const r = await run("Gửi lại từ đầu", () =>
      post(`/internal/agent/dispatches/${d.id}/retry`, { detail: withNames(advice).slice(0, 2000) }),
    );
    if (r?.ok) {
      result.acted = true;
      const offeredTo = (r.data as { offeredTo?: string | null }).offeredTo;
      const who = drivers.find((x) => x.userId === offeredTo)?.code;
      console.log(`   ✅ Đã gửi lại từ đầu.${who ? ` Hệ thống đang mời ${who} (họ nhận được thông báo + chuông).` : ""}`);
    } else if (r?.status === 429) {
      // round bắt đầu từ 1, mỗi lần gửi lại +1. Chưa đủ số lần thì chỉ là "còn sớm": để lần sau thử lại.
      result.retryLater = d.round - 1 < MAX_RETRIES;
      console.log(
        result.retryLater
          ? "   ⏳ Mới gửi lại gần đây, máy chủ bảo đợi đủ 10 phút. Lần kiểm tra sau sẽ thử lại."
          : "   ⏸  Đã gửi lại lượt này đủ số lần, không gửi nữa.",
      );
    }
  }

  for (const x of plan.ask) {
    const r = await run(`Nhắn ${x.code}`, () => note({ driverId: x.userId, kind: "asked_on_duty", data: { count: d.size } }));
    if (r && saved(r)) {
      result.acted = true;
      console.log(`   ✅ Đã nhắn ${x.code}: trên trang /shipper họ thấy "Kho đang cần bạn" + nút Bật nhận việc.`);
      await run("Báo kho", () => note({ kind: "asked_driver", data: { driverCode: x.code } }));
    } else if (r?.ok) console.log(`   ⏸  ${x.code}: đã nhắn gần đây (hoặc đã bật), không nhắn lại.`);
  }

  return result;
}
