// Chạy thử các công cụ mà KHÔNG gọi AI (không cần khoá, không tốn lượt).
// Giúp bạn thấy AI sẽ nhận được dữ liệu gì khi nó gọi công cụ.
// Chạy: npm run tools          (dữ liệu giả)
//       npm run docker -- tools  (dữ liệu từ database, xem scripts/docker-run.mjs)

import { describePlan, planFor } from "./actions.js";
import { checkAnswer, ruleBasedAnswer, withNames } from "./checks.js";
import { loadData } from "./db.js";
import { findStuckDispatches, runTool } from "./tools.js";

await loadData();

const stuck = findStuckDispatches();
console.log("Lượt bị kẹt:", stuck.map((d) => d.id));

for (const d of stuck) {
  console.log(`\n=== xem_luot_giao(${d.id}) ===\n` + runTool("xem_luot_giao", { dispatch_id: d.id }).content);
  console.log(`\n=== xem_nguoi_cho_cua_kho(${d.hubCode}) ===\n` + runTool("xem_nguoi_cho_cua_kho", { hub_code: d.hubCode }).content);
  if (d.toHubCode) {
    console.log(`\n=== xem_xe_dang_toi_kho(${d.toHubCode}) ===\n` + runTool("xem_xe_dang_toi_kho", { hub_code: d.toHubCode }).content);
  }
  // Đề xuất theo luật (KHÔNG dùng AI): đây là thứ kho nhận được khi mọi mô hình đều lỗi.
  console.log(`\n=== Đề xuất theo luật cho ${d.id} ===\n` + withNames(ruleBasedAnswer(d.id)));
  console.log(`\n=== Agent SẼ tự làm (chưa làm, đây chỉ là xem trước) ===\n` + describePlan(planFor(d)).join("\n"));
}

// Thử phần soát lại với câu trả lời CŨ của Gemini trên dữ liệu giả (có mời lại SP-012 đã từ chối).
if (stuck.some((d) => d.id === "d-6c1a")) {
  console.log("\n=== Soát lại câu trả lời cũ của Gemini cho d-6c1a ===");
  console.log(checkAnswer("d-6c1a", "Gửi lại từ đầu mời SP-012, hoặc nhờ XT-008 bật Nhận việc, hoặc tách cho XT-003").join("\n"));
}
