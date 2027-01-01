// BỘ NÃO GEMINI: gọi Gemini, vòng lặp agent, và dự phòng khi mô hình quá tải.
// Dùng chung cho agent-gemini.ts (chạy một lần) và watch.ts (chạy định kỳ).
//
// So với agent.ts (bản Claude), chỉ phần gọi mô hình khác:
//   - Lời dặn, giới hạn số bước: dùng chung prompt.ts
//   - Công cụ, dữ liệu: dùng chung tools.ts
//   - Vòng lặp: cùng ý tưởng, chỉ khác tên gọi theo thư viện của Google

import { ApiError, GoogleGenAI, type Content, type FunctionDeclaration, type Part } from "@google/genai";
import { MAX_STEPS, SYSTEM, taskFor } from "./prompt.js";
import { runTool, toolDefinitions } from "./tools.js";
import { aiRest } from "./ai-rest.js";
import { ruleBasedAnswer } from "./checks.js";

// ---------- PHẦN 1: BỘ NÃO (khác bản Claude) ----------

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// DỰ PHÒNG: danh sách mô hình, thử lần lượt. Mỗi mô hình có hạn mức miễn phí riêng,
// nên mô hình đầu quá tải thì mô hình sau thường vẫn chạy được.
// GEMINI_MODEL trong .env (nếu có) được thử đầu tiên. Xem tên đúng: npm run gemini:models
export const MODELS = [
  ...new Set(
    [process.env.GEMINI_MODEL, "gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.1-flash-lite"].filter(
      (m): m is string => Boolean(m),
    ),
  ),
];

// Đổi mô tả công cụ từ dạng của Claude sang dạng của Gemini.
// Nội dung y hệt (tên, công dụng, JSON Schema), chỉ khác tên trường:
//   Claude: { name, description, input_schema }
//   Gemini: { name, description, parametersJsonSchema }
const functionDeclarations: FunctionDeclaration[] = toolDefinitions.map((t) => ({
  name: t.name,
  description: t.description,
  parametersJsonSchema: t.input_schema,
}));

// ---------- PHẦN 3: VÒNG LẶP ----------
//
// Bảng đối chiếu tên gọi:
//   Claude                         Gemini
//   messages                       contents
//   role "assistant"               role "model"
//   khối "tool_use"                part có "functionCall"
//   khối "tool_result"             part có "functionResponse"
//   stop_reason "tool_use"         câu trả lời có functionCall
//   stop_reason "end_turn"         câu trả lời KHÔNG có functionCall

/** Mỗi lần gọi Gemini chờ tối đa bao lâu. */
const REQUEST_TIMEOUT_MS = 45_000;

/** Lỗi tạm thời: máy chủ bận (503), gọi quá nhanh (429), mạng chập chờn, hoặc chờ quá lâu. */
const isTemporary = (err: unknown) =>
  (err instanceof ApiError && (err.status === 503 || err.status === 429)) ||
  (err instanceof TypeError && err.message === "fetch failed") ||
  // Quá thời gian chờ (AbortSignal.timeout)
  (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError"));

/** Thử lại 1 lần sau 5 giây. Vẫn lỗi thì để main() chuyển sang mô hình khác, đỡ phải đợi lâu. */
async function withRetry<T>(deadline: number, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    if (!isTemporary(err)) throw err;
    // Bị treo thì đổi mô hình luôn, không chờ thêm một lần treo nữa. Sắp hết giờ cũng vậy.
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    if (timedOut || deadline - Date.now() < 10_000) throw err;
    console.log("  ⏳ Lỗi tạm thời, đợi 5 giây rồi thử lại...");
    await new Promise((r) => setTimeout(r, 5000));
    return call();
  }
}

/** Hết thời gian dành cho một lượt (xem askWithFallback). */
class OutOfTime extends Error {
  name = "OutOfTime";
}

/** Lỗi thì nên thử mô hình khác, không phải dừng hẳn. */
export const isSkippable = (err: unknown): boolean =>
  err instanceof OutOfTime || isTemporary(err) || (err instanceof ApiError && err.status === 404);

export type ModelRequest = {
  contents: Content[];
  model: string;
  deadline: number;
  system: string;
  tools?: FunctionDeclaration[];
  /** Bắt trả lời đúng khuôn JSON này. */
  json?: unknown;
};

/** Gọi Gemini MỘT lần, dùng cho các bản LangGraph. */
export async function callModel(r: ModelRequest): Promise<Content> {
  const response = await withRetry(r.deadline, () => {
    if (Date.now() >= r.deadline) throw new OutOfTime();
    return ai.models.generateContent({
      model: r.model,
      contents: r.contents,
      config: {
        systemInstruction: r.system,
        ...(r.tools ? { tools: [{ functionDeclarations: r.tools }] } : {}),
        ...(r.json ? { responseMimeType: "application/json", responseJsonSchema: r.json } : {}),
        abortSignal: AbortSignal.timeout(Math.max(1000, Math.min(REQUEST_TIMEOUT_MS, r.deadline - Date.now()))),
      },
    });
  });
  return response.candidates?.[0]?.content ?? { role: "model", parts: [] };
}

async function askAgent(task: string, MODEL: string, deadline: number): Promise<string> {
  // Toàn bộ cuộc hội thoại. Gemini cũng không nhớ gì giữa các lần gọi.
  const contents: Content[] = [{ role: "user", parts: [{ text: task }] }];

  for (let step = 1; step <= MAX_STEPS; step++) {
    if (Date.now() >= deadline) throw new OutOfTime();
    console.log(`\n  ── Bước ${step}: gửi cho Gemini (${contents.length} tin trong lịch sử)`);

    const response = await withRetry(deadline, () =>
      ai.models.generateContent({
        model: MODEL,
        contents,
        config: {
          systemInstruction: SYSTEM,
          tools: [{ functionDeclarations }],
          // Xin Gemini trả về tóm tắt suy nghĩ, để bạn đọc được nó nghĩ gì.
          thinkingConfig: { includeThoughts: true },
          // Một lần gọi chờ tối đa REQUEST_TIMEOUT_MS, và không vượt quá thời gian còn lại của lượt.
          // Treo thì huỷ, coi như lỗi tạm thời và đổi mô hình.
          abortSignal: AbortSignal.timeout(Math.max(1000, Math.min(REQUEST_TIMEOUT_MS, deadline - Date.now()))),
        },
      }),
    );

    const reply = response.candidates?.[0]?.content;
    if (!reply?.parts?.length) {
      // Không có nội dung: thường do bộ lọc an toàn hoặc lỗi phía Google.
      return `(Gemini không trả lời. Lý do: ${response.candidates?.[0]?.finishReason ?? "không rõ"})`;
    }

    // In ra những gì Gemini trả về ở bước này.
    for (const part of reply.parts) {
      if (part.thought && part.text) {
        console.log(`  💭 Gemini nghĩ: ${part.text.replace(/\s+/g, " ").slice(0, 300)}`);
      } else if (part.functionCall) {
        console.log(`  🔧 Gemini xin gọi: ${part.functionCall.name}(${JSON.stringify(part.functionCall.args)})`);
      }
    }

    // Lưu câu trả lời vào lịch sử, GIỮ NGUYÊN mọi phần (kể cả "chữ ký suy nghĩ"
    // thoughtSignature mà Gemini cần thấy lại ở lượt sau).
    contents.push(reply);

    const calls = reply.parts.filter((p) => p.functionCall).map((p) => p.functionCall!);

    // Trường hợp 1: không xin gọi công cụ nào -> đã trả lời xong.
    if (calls.length === 0) {
      return reply.parts
        .filter((p) => p.text && !p.thought)
        .map((p) => p.text)
        .join("\n");
    }

    // Trường hợp 2: xin gọi công cụ -> CHƯƠNG TRÌNH CỦA BẠN chạy, rồi gửi kết quả lại.
    // Hàm runTool() là CÙNG MỘT HÀM với bản Claude.
    const results: Part[] = calls.map((call) => {
      const result = runTool(call.name ?? "", call.args ?? {});
      console.log(`  📦 Kết quả ${call.name}: ${result.content.replace(/\s+/g, " ").slice(0, 160)}...`);
      return {
        functionResponse: {
          id: call.id, // nối kết quả với đúng yêu cầu
          name: call.name,
          // Gemini cần kết quả là một object, nên bọc trong { output } hoặc { error }.
          response: result.isError ? { error: result.content } : { output: JSON.parse(result.content) },
        },
      };
    });
    contents.push({ role: "user", parts: results });
  }
  return `(Dừng sau ${MAX_STEPS} bước mà chưa có kết luận.)`;
}

/**
 * Thử từng mô hình. Một mô hình lỗi thì BẮT ĐẦU LẠI từ đầu với mô hình sau
 * (không nối tiếp hội thoại cũ, vì phần suy nghĩ của mô hình này không dùng được cho mô hình khác).
 * Tất cả đều lỗi thì dùng đề xuất theo luật: kho LUÔN nhận được câu trả lời.
 */
export async function askWithFallback(
  dispatchId: string,
  hubCode: string,
  /** Thời gian tối đa cho cả lượt (mọi mô hình cộng lại). Hết giờ thì dùng đề xuất theo luật. */
  budgetMs = Math.max(30, Number(process.env.AGENT_MAX_SEC) || 120) * 1000,
): Promise<{ answer: string; fromAI: boolean }> {
  const deadline = Date.now() + budgetMs;
  for (const model of MODELS) {
    if (Date.now() >= deadline) break;
    console.log(`\n  🧠 Dùng mô hình ${model}`);
    try {
      const answer = await askAgent(taskFor(dispatchId, hubCode), model, deadline);
      aiRest.worked();
      return { answer, fromAI: true };
    } catch (err) {
      if (err instanceof OutOfTime) break;
      if (isTemporary(err)) console.log(`  ↪️  ${model} đang bận hoặc quá chậm, chuyển mô hình khác.`);
      else if (err instanceof ApiError && err.status === 404) console.log(`  ↪️  Không có mô hình ${model}, chuyển mô hình khác.`);
      else throw err; // lỗi khác (khoá sai...) thì dừng hẳn, báo cho người chạy
    }
  }
  console.log(
    Date.now() >= deadline
      ? `\n  ↪️  Quá ${Math.round(budgetMs / 1000)} giây cho lượt này, dùng đề xuất theo luật.`
      : "\n  ↪️  Mọi mô hình đều không dùng được, chuyển sang đề xuất theo luật.",
  );
  aiRest.failed();
  return { answer: ruleBasedAnswer(dispatchId), fromAI: false };
}
