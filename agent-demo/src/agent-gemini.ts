// AGENT GỢI Ý XỬ LÝ LƯỢT GIAO BỊ KẸT, BẢN GEMINI: CHẠY MỘT LẦN.
// Bộ não (gọi Gemini, vòng lặp, dự phòng mô hình) nằm ở gemini-brain.ts, dùng chung với watch.ts.
//
// Chạy: npm run gemini            (dữ liệu giả)
//       npm run docker -- gemini  (dữ liệu từ database)

import { ApiError } from "@google/genai";
import { carryOut, describePlan, planFor } from "./actions.js";
import { printResult } from "./checks.js";
import { loadData } from "./db.js";
import { MODELS, askWithFallback } from "./gemini-brain.js";
import { findStuckDispatches } from "./tools.js";

// ---------- CHƯƠNG TRÌNH CHÍNH (giống bản Claude) ----------

async function main() {
  if (!process.env.GEMINI_API_KEY) {
    console.error("Chưa có khoá Gemini. Lấy khoá ở https://aistudio.google.com/apikey");
    console.error("rồi điền GEMINI_API_KEY vào file .env (chép từ .env.example).");
    process.exit(1);
  }
  console.log(`Thứ tự mô hình: ${MODELS.join(" → ")} → đề xuất theo luật`);

  // Đọc database thật (nếu có DATABASE_URL), không thì dùng dữ liệu giả.
  await loadData();

  // Bước A: CODE tìm lượt kẹt (không gọi AI).
  // Chạy riêng một lượt: npm run gemini -- d-cb58  (bỏ trống thì chạy mọi lượt kẹt)
  const only = process.argv[2];
  const stuck = findStuckDispatches().filter((d) => !only || d.id === only);
  console.log(`Tìm thấy ${stuck.length} lượt bị kẹt: ${stuck.map((d) => d.id).join(", ")}`);

  // Bước B: với mỗi lượt kẹt, nhờ AGENT tìm nguyên nhân và đề xuất.
  for (const d of stuck) {
    console.log(`\n══════════ Lượt ${d.id} ══════════`);
    const result = await askWithFallback(d.id, d.hubCode);
    printResult(d.id, d.hubCode, result.answer, result.fromAI);
    const plan = planFor(d);
    console.log(`\n🛠  Agent tự làm:`);
    for (const line of describePlan(plan)) console.log(`   ${line}`);
    await carryOut(d, plan, result.answer);
  }
}

main().catch((err) => {
  if (err instanceof ApiError && (err.status === 400 || err.status === 403)) {
    console.error(`Khoá hoặc yêu cầu không hợp lệ (${err.status}): ${err.message}`);
  } else if (err instanceof ApiError) {
    console.error(`Lỗi từ Gemini (${err.status}): ${err.message}`);
  } else {
    console.error(err);
  }
  process.exitCode = 1; // thoát êm, không cắt ngang kết nối mạng đang đóng
});
