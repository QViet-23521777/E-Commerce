// AGENT TỰ CHẠY ĐỊNH KỲ: cứ mỗi vài phút đọc lại database, tìm lượt kẹt, in đề xuất ra màn hình.
//
//   npm run docker -- watch          (mặc định 5 phút một lần, đổi bằng AGENT_INTERVAL_MIN trong .env)
//   Dừng: bấm Ctrl+C
//
// Tiết kiệm lượt gọi miễn phí: một lượt kẹt chỉ được hỏi lại AI khi TÌNH HÌNH THAY ĐỔI
// (có người từ chối thêm, người chở bật/tắt "Nhận việc", nhận thêm kiện, đổi vị trí...).
// Không đổi thì giữ đề xuất cũ, không gọi AI.

import { canAct, carryOut, describePlan, planFor } from "./actions.js";
import { autoDispatchLoop, autoDispatchOn } from "./auto-dispatch.js";
import { printResult } from "./checks.js";
import { forecastOn, forecastPass, peakOn } from "./forecast.js";
import { lateOn, latePass } from "./late.js";
import { drivers, offers, type Dispatch } from "./data.js";
import { loadData } from "./db.js";
import { MODELS, askWithFallback } from "./gemini-brain.js";
import { findStuckDispatches, kmTo } from "./tools.js";

const INTERVAL_MIN = Math.max(1, Number(process.env.AGENT_INTERVAL_MIN) || 5);

/** Đã đề xuất gì cho lượt nào, lúc đó tình hình ra sao. */
const remembered = new Map<string, { signature: string; at: Date; advice: string; retryLater: boolean }>();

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

async function round() {
  console.log(`\n━━━━━━━━━━━━━━ ${clock()} · kiểm tra lượt kẹt ━━━━━━━━━━━━━━`);
  await loadData();
  const stuck = findStuckDispatches();

  // Lượt từng kẹt nay đã có người nhận (hoặc bị huỷ).
  for (const id of remembered.keys()) {
    if (!stuck.some((d) => d.id === id)) {
      console.log(`✔️  Lượt ${id} không còn kẹt.`);
      remembered.delete(id);
    }
  }

  if (stuck.length === 0) {
    console.log("Không có lượt nào kẹt.");
    return;
  }

  for (const d of stuck) {
    const signature = signatureOf(d);
    const before = remembered.get(d.id);
    if (before?.signature === signature) {
      if (!before.retryLater) {
        console.log(`⏸  Lượt ${d.id}: tình hình không đổi từ ${clock(before.at)}, giữ đề xuất cũ (không gọi AI).`);
        continue;
      }
      // Tình hình không đổi nhưng lần trước máy chủ bảo "còn sớm": thử gửi lại, dùng lại đề xuất cũ (không gọi AI).
      console.log(`⏳ Lượt ${d.id}: thử gửi lại lần nữa (đề xuất từ ${clock(before.at)}, không gọi AI).`);
      const done = await carryOut(d, planFor(d), before.advice);
      before.retryLater = done.retryLater;
      continue;
    }
    console.log(`\n══════════ Lượt ${d.id} (${before ? "tình hình đã thay đổi" : "mới kẹt"}) ══════════`);
    const result = await askWithFallback(d.id, d.hubCode);
    printResult(d.id, d.hubCode, result.answer, result.fromAI);
    const plan = planFor(d);
    console.log(`\n🛠  Agent tự làm:`);
    for (const line of describePlan(plan)) console.log(`   ${line}`);
    const done = await carryOut(d, plan, result.answer);
    remembered.set(d.id, { signature, at: new Date(), advice: result.answer, retryLater: done.retryLater });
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
console.log(canAct() ? "🛠  Chế độ TỰ LÀM: gửi lại từ đầu, nhắn người chở, báo kho." : "👀 Chế độ CHỈ ĐỀ XUẤT (chưa có TRACKING_AGENT_URL + AGENT_SECRET).");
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
