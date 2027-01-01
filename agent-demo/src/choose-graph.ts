// CHỌN PHƯƠNG ÁN CHO ĐƠN BÌNH THƯỜNG, bằng LangGraph.
//
//   xem ──► (một phương án rõ ràng) ──► xong, KHÔNG gọi AI
//    └────► chon ──► kiem_tra ──► xong
//
// Phương án nào máy chủ đưa ra cũng hợp lệ. AI lỗi, chậm hay chọn bậy thì dùng phương án đứng đầu.

import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { aiRest, type AiRest } from "./ai-rest.js";
import { MODELS, callModel, isSkippable } from "./gemini-brain.js";
import type { Think } from "./stuck-graph.js";

export type Load = { orderIds: string[]; driverId: string; driverCode: string | null; km: number; minutes: number; late: number; /** Lần từ chối gần đây của người này, nếu còn tính. */ said?: { reason: string; value: number | null } | null };
export type Job = {
  hubId: string;
  hubName: string;
  legKind: "pickup" | "transfer" | "last_mile";
  toHubName: string | null;
  count: number;
  clear: boolean;
  options: { kind: string; km: number; late: number; lateMin: number; loads: Load[] }[];
  rest: string[];
  later: string[];
};
export type Choice = { index: number; reason: string | null; askedAI: boolean; fromAI: boolean };
type Deps = { think?: Think; models?: string[]; budgetMs?: number; allowAI?: boolean; always?: boolean; rest?: AiRest };

const SYSTEM = `Bạn chọn cách chia đơn cho một kho giao hàng. Mọi phương án đều hợp lệ, số liệu đã tính sẵn và đúng.
Cân nhắc theo thứ tự: ít đơn trễ và ít phút trễ, rồi tổng km ngắn, rồi ít chuyến, rồi chia đều việc giữa mọi người.
Ai vừa từ chối thì chuyến giao cho người đó nên hợp với lý do họ nói, kẻo lại bị từ chối.
Đừng đổi vài phút trễ lấy thật nhiều km, và ngược lại. Trả lời JSON: ma là chữ cái phương án, ly_do là một câu tiếng Việt ngắn, dễ hiểu, không ngoặc, nói về cách chia này chứ không nhắc chữ cái hay phương án khác vì kho không thấy chúng.`;

const SAID: Record<string, string> = { many: "kêu nhiều quá", far: "kêu xa quá", later: "hẹn lát nữa", direction: "chỉ đi một hướng", off: "nghỉ" };
const saidText = (s: Load["said"]) => (s && SAID[s.reason] ? `, vừa từ chối vì ${SAID[s.reason]}${s.reason === "many" && s.value ? `, nhận được ${s.value} kiện` : ""}` : "");

/** Đúng những gì AI thấy: mã người chở và số liệu. Không mã đơn, không mã kho, không địa chỉ. */
export const describeJob = (job: Job): string =>
  job.options
    .map((o, i) => {
      const loads = o.loads.map((l) => `${l.driverCode ?? "người chở"} ${l.orderIds.length} kiện, ${l.km} km, ${l.minutes} phút, ${l.late} đơn trễ${saidText(l.said)}`);
      return `Phương án ${"ABCD"[i]}: tổng ${o.km} km, ${o.loads.length} chuyến, ${o.late} đơn trễ, trễ tổng ${o.lateMin} phút.\n  ${loads.join("\n  ")}`;
    })
    .join("\n");

const State = Annotation.Root({
  raw: Annotation<string | null>,
  index: Annotation<number>,
  reason: Annotation<string | null>,
  askedAI: Annotation<boolean>,
  fromAI: Annotation<boolean>,
});

export async function chooseOption(job: Job, deps: Deps = {}): Promise<Choice> {
  const think = deps.think ?? callModel;
  const deadline = Date.now() + (deps.budgetMs ?? 20_000);
  const keys = job.options.map((_, i) => "ABCD"[i]);

  const xem = () => ({ index: 0, reason: null, raw: null, askedAI: false, fromAI: false });
  const needsAI = () => ((!job.clear || deps.always) && job.options.length > 1 && deps.allowAI !== false ? "chon" : "xong");

  const chon = async () => {
    for (const model of deps.models ?? MODELS) {
      if (Date.now() >= deadline) break;
      try {
        const reply = await think({
          contents: [{ role: "user", parts: [{ text: describeJob(job) }] }],
          model,
          deadline,
          system: SYSTEM,
          json: { type: "object", properties: { ma: { type: "string", enum: keys }, ly_do: { type: "string" } }, required: ["ma", "ly_do"] },
        });
        (deps.rest ?? aiRest).worked();
        return { askedAI: true, raw: (reply.parts ?? []).filter((p) => p.text && !p.thought).map((p) => p.text).join("") };
      } catch (err) {
        if (!isSkippable(err)) break; // khoá sai...: hàng vẫn phải đi, dùng phương án đứng đầu
      }
    }
    (deps.rest ?? aiRest).failed();
    return { askedAI: true, raw: null };
  };

  const kiem_tra = (s: typeof State.State) => {
    try {
      const { ma, ly_do } = JSON.parse(s.raw ?? "") as { ma?: unknown; ly_do?: unknown };
      const index = keys.indexOf(String(ma));
      if (index >= 0) return { index, fromAI: true, reason: typeof ly_do === "string" && !/phương án/i.test(ly_do) ? ly_do.replace(/["“”()]/g, "").slice(0, 200) : null };
    } catch {
      // không phải JSON: dùng phương án đứng đầu
    }
    return { index: 0, fromAI: false, reason: null };
  };

  const graph = new StateGraph(State)
    .addNode("xem", xem)
    .addNode("chon", chon)
    .addNode("kiem_tra", kiem_tra)
    .addEdge(START, "xem")
    .addConditionalEdges("xem", needsAI, { chon: "chon", xong: END })
    .addEdge("chon", "kiem_tra")
    .addEdge("kiem_tra", END)
    .compile();
  const { index, reason, askedAI, fromAI } = await graph.invoke({});
  return { index, reason, askedAI, fromAI };
}
