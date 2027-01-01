// BƯỚC TIẾP THEO KHI SHIPPER TỪ CHỐI, bằng LangGraph.
//
//   xem ──► (một cách duy nhất) ──► xong, KHÔNG gọi AI
//    └───► chon ──► kiem_tra ──► xong
//
// Máy chủ đã kiểm tra lý do bằng số liệu và chỉ đưa ra các cách hợp luật. Cách đứng đầu là cách code tự chọn;
// AI lỗi, chậm hay chọn bậy thì dùng cách đó. Lý do gõ bằng chữ thì AI đọc bằng readText.

import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { MODELS, callModel, isSkippable } from "./gemini-brain.js";
import { aiRest, type AiRest } from "./ai-rest.js";
import type { Think } from "./stuck-graph.js";

export type Area = "N" | "E" | "S" | "W" | "near";
export type Reason = "many" | "far" | "later" | "direction" | "off" | "other";
export type NextKind = "areas" | "smaller" | "wait" | "borrow";
export type NextOption = { kind: NextKind; loads: { driverCode: string | null; count: number; km: number }[]; left: number; km: number; waitMin: number | null; lenders: number };
export type NextJob = {
  dispatchId: string;
  hubId: string;
  count: number;
  km: number;
  spread: boolean;
  areas: Partial<Record<Area, number>>;
  refusals: { driverCode: string | null; reason: Reason | null; value: number | null; area: Area | null; verdict: "confirmed" | "spread" | "unclear"; usual: number | null }[];
  unread: { offerId: string; text: string }[];
  options: NextOption[];
};
export type NextChoice = { kind: NextKind; reason: string | null; askedAI: boolean; fromAI: boolean };
type Deps = { think?: Think; models?: string[]; budgetMs?: number; allowAI?: boolean; rest?: AiRest };

const WAY: Record<Area, string> = { N: "Bắc", E: "Đông", S: "Nam", W: "Tây", near: "gần kho" };
const areasText = (a: NextJob["areas"]) => (Object.keys(WAY) as Area[]).filter((k) => a[k]).map((k) => `${a[k]} kiện ${WAY[k]}`).join(", ");

const saidText = (r: NextJob["refusals"][number]): string => {
  const who = r.driverCode ?? "một shipper";
  const said = {
    many: `kêu nhiều quá, nhận được ${r.value} kiện`, far: "kêu xa quá", later: `hẹn ${r.value} phút nữa`, direction: `chỉ đi hướng ${r.area ? WAY[r.area] : "khác"}`, off: "nghỉ", other: "lý do khác",
  }[r.reason ?? "other"];
  const usual = r.usual ? `, thường nhận ${r.usual} kiện một lần` : "";
  const check = { confirmed: "số liệu khớp", spread: "số kiện không nhiều so với họ, nhưng đơn nằm rải nhiều hướng", unclear: "số liệu không cho thấy rõ" }[r.verdict];
  return r.reason === null ? `${who}: từ chối, không nói lý do` : `${who}: ${said}${usual}. Kiểm tra: ${check}`;
};
const optionText = (o: NextOption): string => {
  const loads = o.loads.map((l) => `${l.driverCode ?? "một shipper"} ${l.count} kiện ${l.km} km`).join("; ");
  const left = o.left ? `. Còn ${o.left} kiện chưa có ai` : "";
  if (o.kind === "areas") return `Chia theo hướng, mỗi chuyến một hướng: ${loads}. Tổng ${o.km} km${left}`;
  if (o.kind === "smaller") return `Giảm số kiện mỗi chuyến đúng như họ nói: ${loads}. Tổng ${o.km} km${left}`;
  if (o.kind === "wait") return `Chờ ${o.waitMin} phút cho người đã hẹn`;
  return `Mời shipper rảnh của kho lân cận, có ${o.lenders} người; họ phải chạy thêm đường tới lấy hàng`;
};
/** Đúng những gì AI thấy: mã người chở, số kiện, km tròn, hướng. */
export const describeNext = (j: NextJob): string =>
  `Chuyến đang kẹt: ${j.count} kiện, ${j.km} km, gồm ${areasText(j.areas)}.\nCâu trả lời của shipper:\n${j.refusals.map((r) => `- ${saidText(r)}.`).join("\n") || "- chưa ai nói lý do."}` +
  `\nCác cách làm được ngay:\n${j.options.map((o, i) => `${"ABCD"[i]}. ${optionText(o)}.`).join("\n")}`;

const SYSTEM = `Bạn chọn bước tiếp theo cho một chuyến giao hàng bị shipper từ chối. Cách nào trong danh sách cũng hợp lệ.
Mục tiêu theo thứ tự: giao được hết kiện, shipper chịu nhận, ít km và ít chuyến, rồi mới tới nhanh.
Đơn nằm rải nhiều hướng thì giảm số kiện không giúp gì, nên chia theo hướng. Thật sự nhiều kiện hoặc xa thì giảm kiện.
Người kho lân cận phải chạy xa tới lấy, chỉ gọi khi người của kho không nhận hết được.
Trả lời JSON: ly_do là một câu tiếng Việt ngắn cho nhân viên kho, không nhắc chữ cái hay cách khác; ma là chữ cái của cách được chọn.`;

const State = Annotation.Root({ raw: Annotation<string | null>, kind: Annotation<NextKind>, reason: Annotation<string | null>, askedAI: Annotation<boolean>, fromAI: Annotation<boolean> });

const askJson = async (text: string, system: string, json: unknown, deps: Deps, deadline: number): Promise<string | null> => {
  for (const model of deps.models ?? MODELS) {
    if (Date.now() >= deadline) break;
    try {
      const reply = await (deps.think ?? callModel)({ contents: [{ role: "user", parts: [{ text }] }], model, deadline, system, json });
      (deps.rest ?? aiRest).worked();
      return (reply.parts ?? []).filter((p) => p.text && !p.thought).map((p) => p.text).join("");
    } catch (err) {
      if (!isSkippable(err)) break; // khoá sai...: đơn vẫn phải đi, dùng cách đứng đầu
    }
  }
  (deps.rest ?? aiRest).failed();
  return null;
};

export async function chooseNext(job: NextJob, deps: Deps = {}): Promise<NextChoice> {
  const keys = job.options.map((_, i) => "ABCD"[i]);
  const deadline = Date.now() + (deps.budgetMs ?? 20_000);
  const first = job.options[0].kind;
  const graph = new StateGraph(State)
    .addNode("xem", () => ({ raw: null, kind: first, reason: null, askedAI: false, fromAI: false }))
    .addNode("chon", async () => ({
      askedAI: true,
      raw: await askJson(describeNext(job), SYSTEM, { type: "object", properties: { ly_do: { type: "string" }, ma: { type: "string", enum: keys } }, required: ["ly_do", "ma"] }, deps, deadline),
    }))
    .addNode("kiem_tra", (s) => {
      try {
        const { ma, ly_do } = JSON.parse(s.raw ?? "") as { ma?: unknown; ly_do?: unknown };
        const o = job.options[keys.indexOf(String(ma))];
        if (o) return { kind: o.kind, fromAI: true, reason: typeof ly_do === "string" && !/phương án|cách [A-D]\b/i.test(ly_do) ? ly_do.replace(/["“”()]/g, "").slice(0, 200) : null };
      } catch {
        // không phải JSON
      }
      return { kind: first, fromAI: false, reason: null };
    })
    .addEdge(START, "xem")
    .addConditionalEdges("xem", () => (job.options.length > 1 && deps.allowAI !== false ? "chon" : "xong"), { chon: "chon", xong: END })
    .addEdge("chon", "kiem_tra")
    .addEdge("kiem_tra", END)
    .compile();
  const { kind, reason, askedAI, fromAI } = await graph.invoke({});
  return { kind, reason, askedAI, fromAI };
}

// ---------- ĐỌC LÝ DO GÕ BẰNG CHỮ ----------
export type Reading = { reason: Exclude<Reason, "other">; value: number | null; area: Area | null };
const READ = `Shipper từ chối một chuyến giao hàng và gõ lý do. Câu có thể không dấu, viết tắt. Ghi lại lý do CHÍNH bằng JSON.
ly_do: many là nhiều kiện quá; far là xa quá; later là lát nữa mới đi được; direction là chỉ chịu đi một hướng; off là hôm nay không đi nữa; unknown là không rõ.
so: với many là số kiện nhiều nhất họ chịu nhận; với later là số phút nữa đi được; còn lại hoặc không nói thì 0.
huong: chỉ với direction, hướng họ CHỊU đi: N Bắc, E Đông, S Nam, W Tây; còn lại là none.`;
const READ_JSON = {
  type: "object", required: ["ly_do", "so", "huong"],
  properties: { ly_do: { type: "string", enum: ["many", "far", "later", "direction", "off", "unknown"] }, so: { type: "integer" }, huong: { type: "string", enum: ["N", "E", "S", "W", "none"] } },
};
/** Số điện thoại hay mã dài không cần để hiểu lý do. */
export const masked = (text: string): string => text.replace(/\d(?:[\s.-]?\d){5,}/g, "[số]");

export async function readText(text: string, count: number, deps: Deps = {}): Promise<Reading | null> {
  const raw = await askJson(`Được mời ${count} kiện. Shipper viết: "${masked(text)}"`, READ, READ_JSON, deps, Date.now() + (deps.budgetMs ?? 20_000));
  try {
    const r = JSON.parse(raw ?? "") as { ly_do?: unknown; so?: unknown; huong?: unknown };
    const n = typeof r.so === "number" && Number.isInteger(r.so) && r.so > 0 ? r.so : null;
    switch (r.ly_do) {
      case "many": return n !== null && n < count ? { reason: "many", value: n, area: null } : null;
      case "later": return n !== null ? { reason: "later", value: n <= 15 ? 15 : n <= 30 ? 30 : 60, area: null } : null;
      case "direction": return ["N", "E", "S", "W"].includes(String(r.huong)) ? { reason: "direction", value: null, area: r.huong as Area } : null;
      case "far": case "off": return { reason: r.ly_do, value: null, area: null };
    }
  } catch {
    // không đọc được
  }
  return null;
}
