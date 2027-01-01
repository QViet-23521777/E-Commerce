// AGENT ĐƠN KẸT VIẾT BẰNG LANGGRAPH. Bật bằng AGENT_BRAIN=langgraph.
//
//   doc ──► nghi ──► cong_cu ──┐
//            ▲ ▲               │
//            │ └───────────────┘
//            └──── kiem_tra (sai thì cho sửa MỘT lần)
//   nghi lỗi hết mô hình, hết giờ, hết bước, hoặc sửa vẫn sai ──► theo_luat
//
// So với gemini-brain.ts: cùng lời dặn, cùng công cụ, cùng cách gọi Gemini. Khác ở chỗ
// mỗi bước là một "nút", và đường đi giữa các nút được khai báo rõ ở cuối tệp.

import type { Content, FunctionDeclaration, Part } from "@google/genai";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { aiRest, type AiRest } from "./ai-rest.js";
import { problemsIn, ruleBasedAnswer } from "./checks.js";
import { MODELS, callModel, isSkippable, type ModelRequest } from "./gemini-brain.js";
import { MAX_STEPS, SYSTEM, taskFor } from "./prompt.js";
import type { StuckOption } from "./stuck-options.js";
import { runTool, toolDefinitions } from "./tools.js";

export type GraphResult = { answer: string; fromAI: boolean; choice: string | null; steps: number };
export type Think = (req: ModelRequest) => Promise<Content>;
type Deps = { think?: Think; models?: string[]; budgetMs?: number; options?: StuckOption[]; quiet?: boolean; rest?: AiRest };

// ---------- TRẠNG THÁI: thứ được chuyền từ nút này sang nút khác ----------

const State = Annotation.Root({
  dispatchId: Annotation<string>,
  hubCode: Annotation<string>,
  /** Cuộc trò chuyện với Gemini. */
  contents: Annotation<Content[]>,
  step: Annotation<number>,
  /** Đang dùng mô hình thứ mấy trong danh sách. */
  model: Annotation<number>,
  choice: Annotation<string | null>,
  answer: Annotation<string>,
  corrected: Annotation<boolean>,
  fromAI: Annotation<boolean>,
  next: Annotation<"nghi" | "cong_cu" | "kiem_tra" | "theo_luat" | "xong">,
});
type S = typeof State.State;

const EXTRA_RULES = `

Khác với lời dặn ở trên: bạn QUYẾT ĐỊNH, và hệ thống làm ngay. Kho chỉ đọc lời nhắn khi mọi cách tự làm đều không xong.
Có thêm hai công cụ: tinh_phuong_an cho biết hệ thống tự làm được những cách nào, chon_phuong_an để chọn một cách.
Luôn gọi tinh_phuong_an, chọn đúng một cách, rồi mới viết lời nhắn. Hệ thống sẽ tự làm cách bạn chọn,
nên lời nhắn phải nói đúng việc đó, ví dụ: mình đã chia thành hai chuyến nhỏ. Không nhắc tới chữ cái A, B, C.`;

const none = { type: "object", properties: {}, additionalProperties: false };
const planTools: FunctionDeclaration[] = [
  { name: "tinh_phuong_an", description: "Tính các cách hệ thống tự làm được ngay cho lượt này. Cách nào cũng đã kiểm tra là hợp lệ.", parametersJsonSchema: none },
  {
    name: "chon_phuong_an",
    description: "Chọn một cách trong danh sách của tinh_phuong_an.",
    parametersJsonSchema: { type: "object", properties: { ma: { type: "string", description: "Chữ cái của cách được chọn, ví dụ A" } }, required: ["ma"], additionalProperties: false },
  },
];

export async function askWithGraph(dispatchId: string, hubCode: string, deps: Deps = {}): Promise<GraphResult> {
  const think = deps.think ?? callModel;
  const models = deps.models ?? MODELS;
  const deadline = Date.now() + (deps.budgetMs ?? Math.max(30, Number(process.env.AGENT_MAX_SEC) || 120) * 1000);
  const say = (line: string) => void (deps.quiet || console.log(line));
  const { options } = deps;
  const rest = deps.rest ?? aiRest;
  const tools: FunctionDeclaration[] = [
    ...toolDefinitions.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.input_schema })),
    ...(options ? planTools : []),
  ];
  const fresh = (): Partial<S> => ({ contents: [{ role: "user", parts: [{ text: taskFor(dispatchId, hubCode) }] }], step: 0, choice: null, corrected: false });

  // ---------- CÁC NÚT ----------

  const doc = (): Partial<S> => ({ ...fresh(), model: 0, next: "nghi" });

  const nghi = async (s: S): Promise<Partial<S>> => {
    if (s.model >= models.length && models.length > 0) rest.failed();
    if (Date.now() >= deadline || s.step >= MAX_STEPS || s.model >= models.length) return { next: "theo_luat" };
    say(`\n  ── nghi, bước ${s.step + 1}, ${models[s.model]}`);
    let reply: Content;
    try {
      reply = await think({ contents: s.contents, model: models[s.model], deadline, system: SYSTEM + (options ? EXTRA_RULES : ""), tools });
    } catch (err) {
      if (!isSkippable(err)) throw err; // khoá sai...: dừng hẳn, báo cho người chạy
      say(`  ↪️  ${models[s.model]} không dùng được lúc này, chuyển mô hình khác.`);
      // Làm lại từ đầu: phần suy nghĩ của mô hình này không dùng được cho mô hình khác.
      return { ...fresh(), model: s.model + 1, next: "nghi" };
    }
    rest.worked();
    const parts = reply.parts ?? [];
    const contents = [...s.contents, reply];
    if (parts.some((p) => p.functionCall)) return { contents, step: s.step + 1, next: "cong_cu" };
    const answer = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("\n").trim();
    return answer ? { contents, step: s.step + 1, answer, next: "kiem_tra" } : { ...fresh(), model: s.model + 1, next: "nghi" };
  };

  const cong_cu = (s: S): Partial<S> => {
    let { choice } = s;
    const run = (name: string, args: Record<string, unknown>): { output?: unknown; error?: string } => {
      if (options && name === "tinh_phuong_an") return { output: options.map((o) => ({ ma: o.key, cach_lam: o.text })) };
      if (options && name === "chon_phuong_an") {
        const found = options.find((o) => o.key === args.ma);
        if (!found) return { error: `Không có cách ${String(args.ma)}. Chọn một trong: ${options.map((o) => o.key).join(", ")}` };
        choice = found.key;
        return { output: { da_chon: found.text } };
      }
      const r = runTool(name, args);
      return r.isError ? { error: r.content } : { output: JSON.parse(r.content) };
    };
    const results = (s.contents.at(-1)!.parts ?? []).flatMap((p): Part[] => {
      if (!p.functionCall) return [];
      const { id, name = "", args = {} } = p.functionCall;
      say(`  🔧 cong_cu: ${name}(${JSON.stringify(args)})`);
      return [{ functionResponse: { id, name, response: run(name, args) as Record<string, unknown> } }];
    });
    return { contents: [...s.contents, { role: "user", parts: results }], choice, next: "nghi" };
  };

  const kiem_tra = (s: S): Partial<S> => {
    // Người có trong cách đã chọn thì được nhắc tới: hệ thống sắp nhắn hay mời lại chính họ.
    const doing = options?.find((o) => o.key === s.choice)?.text ?? "";
    const wrong = problemsIn(dispatchId, s.answer).filter((w) => !doing.includes(w.split(" ")[0]));
    if (options && !s.choice) wrong.push("Chưa chọn cách nào bằng chon_phuong_an");
    if (wrong.length === 0) return { fromAI: true, next: "xong" };
    say(`  🔍 kiem_tra: ${wrong.join("; ")}`);
    if (s.corrected) return { next: "theo_luat" };
    const text = `Lời nhắn chưa dùng được: ${wrong.join("; ")}. Hãy sửa lại rồi viết lời nhắn mới, chỉ viết lời nhắn.`;
    return { contents: [...s.contents, { role: "user", parts: [{ text }] }], corrected: true, next: "nghi" };
  };

  const theo_luat = (s: S): Partial<S> => {
    say("  ↪️  Dùng đề xuất theo luật.");
    // AI đã chọn được một cách hợp lệ thì vẫn giữ, chỉ thay lời nhắn.
    const chosen = options?.find((o) => o.key === s.choice) ?? options?.[0];
    return { answer: chosen && chosen.action !== "wait" ? chosen.text : ruleBasedAnswer(dispatchId), choice: chosen?.key ?? null, fromAI: false, next: "xong" };
  };

  // ---------- ĐƯỜNG ĐI ----------

  const to = (s: S) => s.next;
  const graph = new StateGraph(State)
    .addNode("doc", doc)
    .addNode("nghi", nghi)
    .addNode("cong_cu", cong_cu)
    .addNode("kiem_tra", kiem_tra)
    .addNode("theo_luat", theo_luat)
    .addEdge(START, "doc")
    .addEdge("doc", "nghi")
    .addConditionalEdges("nghi", to, ["nghi", "cong_cu", "kiem_tra", "theo_luat"])
    .addEdge("cong_cu", "nghi")
    .addConditionalEdges("kiem_tra", to, { nghi: "nghi", theo_luat: "theo_luat", xong: END })
    .addEdge("theo_luat", END)
    .compile();

  const s = await graph.invoke({ dispatchId, hubCode }, { recursionLimit: 4 * MAX_STEPS * Math.max(1, models.length) });
  return { answer: s.answer, fromAI: s.fromAI, choice: s.choice ?? null, steps: s.step };
}
