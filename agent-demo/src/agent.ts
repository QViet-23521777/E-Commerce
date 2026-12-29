// AGENT GỢI Ý XỬ LÝ LƯỢT GIAO BỊ KẸT (bản thử, dữ liệu giả, chỉ đọc)
//
// Agent = 3 phần:
//   PHẦN 1. Bộ não: mô hình Claude, gọi qua thư viện @anthropic-ai/sdk
//   PHẦN 2. Công cụ: các hàm trong tools.ts
//   PHẦN 3. Vòng lặp: hàm askAgent() dưới đây
//
// Chạy: npm start   (cần ANTHROPIC_API_KEY trong file .env)

import Anthropic from "@anthropic-ai/sdk";
import { MAX_STEPS, SYSTEM, taskFor } from "./prompt.js";
import { findStuckDispatches, runTool, toolDefinitions } from "./tools.js";
import { printResult } from "./checks.js";
import { loadData } from "./db.js";

// ---------- PHẦN 1: BỘ NÃO ----------

// new Anthropic() tự đọc khoá từ biến môi trường ANTHROPIC_API_KEY.
const client = new Anthropic();
const MODEL = "claude-opus-5-5";

// Lời dặn (SYSTEM) và giới hạn số bước (MAX_STEPS) nằm ở prompt.ts, dùng chung với bản Gemini.

// ---------- PHẦN 3: VÒNG LẶP ----------

async function askAgent(task: string): Promise<string> {
  // "messages" là toàn bộ cuộc hội thoại. Claude không nhớ gì giữa các lần gọi,
  // nên mỗi lần ta gửi lại toàn bộ lịch sử.
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: task }];

  for (let step = 1; step <= MAX_STEPS; step++) {
    console.log(`\n  ── Bước ${step}: gửi cho Claude (${messages.length} tin trong lịch sử)`);

    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system: SYSTEM,
      tools: toolDefinitions,
      messages,
      // Cho Claude suy nghĩ, và trả về bản tóm tắt suy nghĩ để bạn đọc được nó nghĩ gì.
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "medium" },
      // Nếu Claude Opus 5.5 từ chối vì luật an toàn, máy chủ tự chạy lại bằng mô hình dự phòng.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });

    // In ra những gì Claude trả về ở bước này.
    for (const block of response.content) {
      if (block.type === "thinking" && block.thinking) {
        console.log(`  💭 Claude nghĩ: ${block.thinking.replace(/\s+/g, " ").slice(0, 300)}`);
      } else if (block.type === "tool_use") {
        console.log(`  🔧 Claude xin gọi: ${block.name}(${JSON.stringify(block.input)})`);
      }
    }

    // Lưu câu trả lời của Claude vào lịch sử (giữ nguyên mọi khối, kể cả khối suy nghĩ).
    messages.push({ role: "assistant", content: response.content });

    // Trường hợp 1: Claude trả lời xong, không cần gọi công cụ nữa -> thoát vòng lặp.
    if (response.stop_reason === "end_turn") {
      return response.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n");
    }

    // Trường hợp 2: bị từ chối hoặc hết chỗ viết -> dừng, báo lại.
    if (response.stop_reason === "refusal") return "(Claude từ chối trả lời yêu cầu này.)";
    if (response.stop_reason === "max_tokens") return "(Câu trả lời bị cắt vì quá dài.)";

    // Trường hợp 3: Claude xin gọi công cụ -> CHƯƠNG TRÌNH CỦA BẠN chạy công cụ,
    // rồi gửi kết quả lại cho Claude ở vòng sau.
    if (response.stop_reason === "tool_use") {
      const toolResults: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        const result = runTool(block.name, block.input);
        console.log(`  📦 Kết quả ${block.name}: ${result.content.replace(/\s+/g, " ").slice(0, 160)}...`);
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id, // nối kết quả với đúng yêu cầu của Claude
          content: result.content,
          is_error: result.isError,
        });
      }
      // Mọi kết quả của một bước gửi chung trong MỘT tin nhắn.
      messages.push({ role: "user", content: toolResults });
      continue;
    }

    return `(Dừng vì lý do lạ: ${response.stop_reason})`;
  }
  return `(Dừng sau ${MAX_STEPS} bước mà chưa có kết luận.)`;
}

// ---------- CHƯƠNG TRÌNH CHÍNH ----------

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("Chưa có khoá API. Chép .env.example thành .env rồi điền ANTHROPIC_API_KEY.");
    console.error("Muốn xem công cụ trả về gì mà không cần khoá: npm run tools");
    process.exit(1);
  }

  // Đọc database thật (nếu có DATABASE_URL), không thì dùng dữ liệu giả.
  await loadData();

  // Bước A: CODE tìm lượt kẹt (không tốn tiền, luôn đúng).
  // Chạy riêng một lượt: npm run gemini -- d-cb58  (bỏ trống thì chạy mọi lượt kẹt)
  const only = process.argv[2];
  const stuck = findStuckDispatches().filter((d) => !only || d.id === only);
  console.log(`Tìm thấy ${stuck.length} lượt bị kẹt: ${stuck.map((d) => d.id).join(", ")}`);

  // Bước B: với mỗi lượt kẹt, nhờ AGENT tìm nguyên nhân và đề xuất.
  for (const d of stuck) {
    console.log(`\n══════════ Lượt ${d.id} ══════════`);
    const answer = await askAgent(taskFor(d.id, d.hubCode));
    printResult(d.id, d.hubCode, answer, true);
  }
}

main().catch((err) => {
  if (err instanceof Anthropic.AuthenticationError) {
    console.error("Khoá API sai hoặc chưa có. Kiểm tra ANTHROPIC_API_KEY trong file .env");
  } else if (err instanceof Anthropic.RateLimitError) {
    console.error("Gọi quá nhanh, hãy thử lại sau ít phút.");
  } else if (err instanceof Anthropic.APIError) {
    console.error(`Lỗi từ API (${err.status}): ${err.message}`);
  } else {
    console.error(err);
  }
  process.exitCode = 1; // thoát êm, không cắt ngang kết nối mạng đang đóng
});
