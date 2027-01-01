// AGENT TỰ CHẠY ĐỊNH KỲ: cứ mỗi vài phút đọc lại database, tìm lượt kẹt, in đề xuất ra màn hình.
//
//   npm run docker -- watch          (mặc định 5 phút một lần, đổi bằng AGENT_INTERVAL_MIN trong .env)
//   Dừng: bấm Ctrl+C
//
// Tiết kiệm lượt gọi miễn phí: một lượt kẹt chỉ được hỏi lại AI khi TÌNH HÌNH THAY ĐỔI
// (có người từ chối thêm, người chở bật/tắt "Nhận việc", nhận thêm kiện, đổi vị trí...).
// Không đổi thì giữ đề xuất cũ, không gọi AI.

import { canAct, carryOut, describePlan, planFor, tellHub, type CarryOutResult, type Plan } from "./actions.js";
import { aiRest } from "./ai-rest.js";
import { autoDispatchLoop, autoDispatchOn } from "./auto-dispatch.js";
import { printResult, ruleBasedAnswer } from "./checks.js";
import { HubLast } from "./hub-last.js";
import { nextOn, takenByNext } from "./next-pass.js";
import { forecastOn, forecastPass, peakOn } from "./forecast.js";
import { lateOn, latePass } from "./late.js";
import { drivers, offers, type Dispatch } from "./data.js";
import { loadData } from "./db.js";
import { MODELS, askWithFallback } from "./gemini-brain.js";
import { findStuckDispatches, kmTo } from "./tools.js";
import { stuckOptions, type StuckOption } from "./stuck-options.js";

/** AGENT_BRAIN=langgraph: bản LangGraph. AGENT_PLANNER=1: thêm cách chia nhỏ lượt kẹt. */
const useGraph = process.env.AGENT_BRAIN === "langgraph";
const usePlans = useGraph && process.env.AGENT_PLANNER === "1" && canAct();
/** AI chọn chờ thì cũng chỉ chờ chừng này, sau đó làm cách đứng đầu. */
const MAX_WAIT_MS = 15 * 60_000;

const INTERVAL_MIN = Math.max(1, Number(process.env.AGENT_INTERVAL_MIN) || 5);

/** Đã đề xuất gì cho lượt nào, lúc đó tình hình ra sao. */
const remembered = new Map<string, { signature: string; at: Date; advice: string; retryLater: boolean; told: boolean; action?: StuckOption["action"] }>();
const hubLast = new HubLast();

/** Kho là bước cuối cùng: chỉ nhắn khi agent không làm được gì, và việc đã làm trước đó cũng không có kết quả. */
async function lastResort(d: Dispatch, plan: Plan, advice: string, done: CarryOutResult): Promise<boolean> {
  if (!hubLast.shouldTell(d.id, done, d.status === "offering")) return false;
  return tellHub(d, plan, advice);
}

const clock = (t = new Date()) => t.toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour12: false });

/** "Dấu vân tay" tình hình của một lượt: đổi bất cứ thứ gì liên quan thì chuỗi này đổi. */
const signatureOf = (d: Dispatch): string =>
  JSON.stringify({
    lượt: [d.status, d.round, d.size],
    lờiMời: offers.filter((o) => o.dispatchId === d.id).map((o) => [o.driverId, o.status]),
    ngườiChở: drivers
      .filter((x) => x.hubCode === d.hubCode || (d.toHubCode && x.headingTo === d.toHubCode))
      .map((x) => {
        const km = kmTo(x, d.hubCode);
        // Làm tròn 1 km để người chở nhích vài mét không bị coi là "thay đổi".
        return [x.code, x.onDuty, x.held, x.headingTo, km === null ? null : Math.round(km)];
      }),
  });

/** Hỏi AI. AI hỏng kiểu gì thì code cũng làm thay, lượt kẹt không bị bỏ. */
async function think(d: Dispatch, options?: StuckOption[]): Promise<{ answer: string; fromAI: boolean; choice: string | null }> {
  try {
    if (useGraph) return await (await import("./stuck-graph.js")).askWithGraph(d.id, d.hubCode, { options, ...(aiRest.resting() ? { models: [] } : {}) });
    if (!aiRest.resting()) return { ...(await askWithFallback(d.id, d.hubCode)), choice: null };
  } catch (err) {
    aiRest.failed();
    console.log(`⚠️  AI lỗi: ${(err as Error).message}. Code làm thay.`);
  }
  return { answer: ruleBasedAnswer(d.id), fromAI: false, choice: null };
}

async function round() {
  console.log(`\n━━━━━━━━━━━━━━ ${clock()} · kiểm tra lượt kẹt ━━━━━━━━━━━━━━`);
  // Hỏi trước khi đọc: lượt mà "bước tiếp theo" vừa mời người trong lúc này thì hoặc có ở đây, hoặc đọc lên đã là "đang mời".
  const withNext = nextOn() && canAct() ? await takenByNext() : new Set<string>();
  await loadData();
  const stuck = findStuckDispatches();

  // Lượt từng kẹt nay đã có người nhận (hoặc bị huỷ).
  for (const id of remembered.keys()) {
    if (!stuck.some((d) => d.id === id)) {
      console.log(`✔️  Lượt ${id} không còn kẹt.`);
      remembered.delete(id);
      hubLast.forget(id);
    }
  }

  if (stuck.length === 0) {
    console.log("Không có lượt nào kẹt.");
    return;
  }

  for (const d of stuck) {
    if (withNext.has(d.id)) {
      console.log(`🧭 Lượt ${d.id}: agent "bước tiếp theo" đang lo, không làm trùng.`);
      continue;
    }
    if (d.status === "offering") {
      console.log(`⏳ Lượt ${d.id}: đang hỏi từng người chở, chưa cần làm gì thêm.`);
      continue;
    }
    const options = usePlans ? await stuckOptions(d) : undefined;
    const signature = signatureOf(d) + (options ? options.map((o) => o.action).join() : "");
    const before = remembered.get(d.id);
    if (before?.signature === signature) {
      const top = options?.[0];
      if (top && before.action === "wait" && top.action !== "wait" && Date.now() - before.at.getTime() > MAX_WAIT_MS) {
        console.log(`⏳ Lượt ${d.id}: đã chờ đủ lâu. ${top.text}`);
        const plan = planFor(d);
        const done = await carryOut(d, plan, top.text, top);
        before.retryLater = done.retryLater;
        before.action = top.action;
        before.told = await lastResort(d, plan, top.text, done);
        continue;
      }
      if (!before.retryLater) {
        // Đã nhắn người chở mà mãi chưa ai nhận thì giờ mới tới kho.
        if (!before.told) before.told = await lastResort(d, planFor(d), before.advice, { acted: false, retryLater: false });
        console.log(`⏸  Lượt ${d.id}: tình hình không đổi từ ${clock(before.at)}, giữ đề xuất cũ (không gọi AI).`);
        continue;
      }
      // Tình hình không đổi nhưng lần trước máy chủ bảo "còn sớm": thử gửi lại, dùng lại đề xuất cũ (không gọi AI).
      console.log(`⏳ Lượt ${d.id}: thử gửi lại lần nữa (đề xuất từ ${clock(before.at)}, không gọi AI).`);
      const plan = planFor(d);
      const done = await carryOut(d, plan, before.advice, options?.find((o) => o.action === before.action));
      before.retryLater = done.retryLater;
      before.told = await lastResort(d, plan, before.advice, done);
      continue;
    }
    console.log(`\n══════════ Lượt ${d.id} (${before ? "tình hình đã thay đổi" : "mới kẹt"}) ══════════`);
    const result = await think(d, options);
    const chosen = options?.find((o) => o.key === result.choice) ?? options?.[0];
    if (chosen) console.log(`\n🧭 Cách được chọn: ${chosen.text}`);
    printResult(d.id, d.hubCode, result.answer, result.fromAI);
    const plan = planFor(d);
    console.log(`\n🛠  Agent tự làm:`);
    if (!chosen?.split) for (const line of describePlan(plan)) console.log(`   ${line}`);
    const done = await carryOut(d, plan, result.answer, chosen);
    const told = await lastResort(d, plan, result.answer, done);
    remembered.set(d.id, { signature, at: new Date(), advice: result.answer, retryLater: done.retryLater, told, action: chosen?.action });
  }
}

let stopping = false;
const stop = () => {
  if (stopping) process.exit(0);
  stopping = true;
  console.log("\n⏹  Đang dừng (bấm Ctrl+C lần nữa để dừng ngay)...");
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

if (!process.env.GEMINI_API_KEY) {
  console.error("Chưa có GEMINI_API_KEY trong .env");
  process.exit(1);
}
console.log(canAct() ? "🛠  Chế độ TỰ LÀM: chia nhỏ, mời lại, nhắn người chở; hết cách mới nhắn kho." : "👀 Chế độ CHỈ ĐỀ XUẤT (chưa có TRACKING_AGENT_URL + AGENT_SECRET).");
console.log(`🤖 Agent tự chạy mỗi ${INTERVAL_MIN} phút. Mô hình: ${MODELS.join(" → ")} → đề xuất theo luật. Dừng: Ctrl+C`);

if (lateOn()) console.log("⏰ ĐƠN GIAO MUỘN đang bật: kiểm tra ở mỗi vòng.");
if (forecastOn()) console.log(`👥 DỰ BÁO THIẾU NGƯỜI đang bật, giờ cao điểm: ${peakOn() ? "bật" : "tắt"}.`);

// Chạy riêng, để kiện mới không phải đợi vòng "đơn kẹt" (vòng này có lúc chờ AI cả phút).
const autoDispatch = autoDispatchOn() ? autoDispatchLoop(() => stopping) : Promise.resolve();

while (!stopping) {
  if (lateOn()) await latePass();
  if (forecastOn()) await forecastPass();
  try {
    await round();
  } catch (err) {
    // Database hay mạng lỗi một lần thì báo rồi đợi lần sau, không dừng hẳn.
    console.log(`⚠️  Lần kiểm tra này lỗi: ${(err as Error).message}. Thử lại ở lần sau.`);
  }
  if (stopping) break;
  console.log(`\n💤 Lần kiểm tra tiếp theo lúc ${clock(new Date(Date.now() + INTERVAL_MIN * 60_000))}.`);
  // Ngủ từng giây để Ctrl+C dừng được ngay.
  for (let s = 0; s < INTERVAL_MIN * 60 && !stopping; s++) await new Promise((r) => setTimeout(r, 1000));
}
await autoDispatch;
console.log("Đã dừng.");
