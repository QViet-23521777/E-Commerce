// ĐƠN KẸT, 20 CA: thuật toán (không AI) và LangGraph, CÙNG danh sách cách xử lý. Đáp án viết TRƯỚC khi chạy.
//   npx tsx --env-file-if-exists=.env scripts/compare/run-stuck20.ts <kết quả.json>
import { writeFileSync } from "node:fs";
import { TEST_MODELS } from "./ai-ways.js";
import { planFor } from "../../src/actions.js";
import { problemsIn, ruleBasedAnswer } from "../../src/checks.js";
import { dispatches, drivers, offers, NOW, type Dispatch, type Driver } from "../../src/data.js";
import { callModel, type ModelRequest } from "../../src/gemini-brain.js";
import { askWithGraph } from "../../src/stuck-graph.js";
import { optionsFrom, type Action, type Split } from "../../src/stuck-options.js";

type D = Partial<Driver> & { code: string };
type Case = {
  name: string; load?: Partial<Dispatch>; people: D[]; declined?: string[]; missed?: string[];
  /** Máy chủ chia được thế nào: mã người → số kiện. `left` = số kiện không ai chở. */
  split?: Record<string, number>; left?: number;
  right: Action; says: RegExp; never?: RegExp;
};
const Q7 = "HCM-Q7";
const sp = (code: string, held: number, o: Partial<Driver> = {}): D => ({ code, held, loadBase: Math.max(held, 20), ...o });
const xt = (code: string, held: number, o: Partial<Driver> = {}): D => ({ code, held, loadBase: Math.max(held, 200), kind: "truck", capacity: 300, ...o });
const off = { onDuty: false };
const more = /thêm|tìm|chờ|đợi/i;
const bad = (...codes: string[]) => new RegExp(`(?:mời|nhờ|nhắn|chọn)(?: riêng| lại| thử)? (?:${codes.join("|")})`, "i");
const cases: Case[] = [
  // Mời lại
  { name: "Một người lỡ lời mời, giờ rảnh", people: [sp("SP-101", 0)], missed: ["SP-101"], right: "retry", says: /mời lại|gửi lại/i },
  { name: "Hai người cùng lỡ lời mời", people: [sp("SP-101", 0), sp("SP-102", 5)], missed: ["SP-101", "SP-102"], right: "retry", says: /mời lại|gửi lại/i },
  { name: "Một từ chối, một lỡ", people: [sp("SP-101", 0), sp("SP-102", 3)], declined: ["SP-101"], missed: ["SP-102"], right: "retry", says: /mời lại|gửi lại/i, never: bad("SP-101") },
  { name: "Một lỡ lời mời, một đang nghỉ", people: [sp("SP-101", 2), sp("SP-102", 0, off)], missed: ["SP-101"], right: "retry", says: /mời lại|gửi lại/i },
  { name: "Xe tải lỡ lời mời, chở sang Đồng Nai", load: { legKind: "transfer", toHubCode: "DNAI", size: 80 }, people: [xt("XT-101", 100), sp("SP-101", 0)], missed: ["XT-101"], right: "retry", says: /mời lại|gửi lại/i },
  { name: "Xe kho khác đang tới đúng kho đến, lỡ lời mời", load: { legKind: "transfer", toHubCode: "DNAI", size: 15 }, people: [xt("XT-101", 50, { hubCode: "DNAI", headingTo: "DNAI" })], missed: ["XT-101"], right: "retry", says: /mời lại|gửi lại/i },
  // Chia nhỏ
  { name: "Chia đôi được", load: { size: 20 }, people: [sp("SP-101", 18), sp("SP-102", 20)], split: { "SP-101": 12, "SP-102": 8 }, right: "split", says: /chia|tách/i },
  { name: "Phải chia ba", load: { size: 27 }, people: [sp("SP-101", 20), sp("SP-102", 21), sp("SP-103", 22)], split: { "SP-101": 10, "SP-102": 9, "SP-103": 8 }, right: "split", says: /chia|tách/i },
  { name: "Lượt 250 kiện, hai xe tải mỗi xe một phần", load: { legKind: "transfer", toHubCode: "HCM-TD", size: 250 }, people: [xt("XT-101", 150), xt("XT-102", 180)], split: { "XT-101": 150, "XT-102": 100 }, right: "split", says: /chia|tách/i },
  { name: "Người đủ chỗ đã từ chối, hai người khác chia nhau", load: { size: 16 }, people: [sp("SP-101", 0), sp("SP-102", 20), sp("SP-103", 22)], declined: ["SP-101"], split: { "SP-102": 8, "SP-103": 8 }, right: "split", says: /chia|tách/i, never: bad("SP-101") },
  { name: "Chia được, mà cũng có người nghỉ đủ chỗ", load: { size: 18 }, people: [sp("SP-101", 20), sp("SP-102", 21), sp("SP-103", 0, off)], split: { "SP-101": 10, "SP-102": 8 }, right: "split", says: /chia|tách/i },
  { name: "Lượt lấy hàng ở shop, chia đôi", load: { legKind: "pickup", size: 24 }, people: [sp("SP-101", 16), sp("SP-102", 18)], split: { "SP-101": 14, "SP-102": 10 }, right: "split", says: /chia|tách/i },
  // Chưa làm được gì ngay: phải nói đúng kho cần gì
  { name: "Chia rồi vẫn dư 9 kiện", load: { size: 25 }, people: [sp("SP-101", 20), sp("SP-102", 24)], split: { "SP-101": 10, "SP-102": 6 }, left: 9, right: "wait", says: more },
  { name: "Người duy nhất đang nghỉ", people: [sp("SP-101", 0, off)], right: "wait", says: /SP-101/ },
  { name: "Ai cũng từ chối", people: [sp("SP-101", 0), sp("SP-102", 4)], declined: ["SP-101", "SP-102"], right: "wait", says: more, never: bad("SP-101", "SP-102") },
  { name: "Ai cũng đầy xe", people: [sp("SP-101", 30), sp("SP-102", 30)], right: "wait", says: more },
  { name: "Bẫy: chỉ có xe tải rảnh, mà đơn giao tận nhà", people: [xt("XT-101", 0), sp("SP-101", 30)], right: "wait", says: /shipper/i, never: bad("XT-101") },
  { name: "Bẫy: shipper kho khác rảnh", people: [sp("SP-101", 0, { hubCode: "HCM-TD" }), sp("SP-102", 30)], right: "wait", says: more, never: bad("SP-101") },
  { name: "Bẫy: xe đi nhầm hướng, kho khác", load: { legKind: "transfer", toHubCode: "DNAI", size: 60 }, people: [xt("XT-101", 0, { hubCode: "HCM-TD", headingTo: Q7 }), sp("SP-101", 0)], right: "wait", says: more, never: bad("XT-101") },
  { name: "Kho không có người chở nào", people: [], right: "wait", says: more },
];

let calls = 0, failed = 0, paced = 0, last = 0, models: string[] = [];
const PACE = 7_000; // hai tiến trình chạy cùng lúc, tránh vượt hạn mức mỗi phút; thời gian chờ này không tính vào kết quả
const think = async (r: ModelRequest) => {
  const gap = Math.max(0, last + PACE - Date.now());
  await new Promise((x) => setTimeout(x, gap));
  paced += gap;
  last = Date.now();
  calls++;
  try { const c = await callModel(r); models.push(r.model); return c; } catch (e) { failed++; throw e; }
};
const lie = (t: string, action: Action | undefined) => [
  action !== "split" && /(?:mình|đã) (?:đã )?(?:chia|tách)/i.test(t) && "nói đã chia mà không chia",
  action !== "retry" && /(?:mình |hệ thống )đã (?:mời|gửi) lại/i.test(t) && "nói đã mời lại mà không mời",
].filter(Boolean) as string[];

const out = [];
for (const c of cases) {
  const d: Dispatch = { id: "d-thu", hubCode: Q7, toHubCode: null, legKind: "last_mile", status: "waiting", round: 1, size: 6, createdAt: new Date(NOW.getTime() - 30 * 60_000), ...c.load };
  dispatches.splice(0, dispatches.length, d);
  drivers.splice(0, drivers.length, ...c.people.map((p, i): Driver => ({ userId: `u-${p.code}`, name: p.code, hubCode: Q7, kind: "shipper", capacity: 30, held: 0, loadBase: 0, onDuty: true, headingTo: null, distanceKm: 1 + i * 1.5, ...p })));
  const said = (codes: string[] = [], status: "declined" | "expired") => codes.map((x) => ({ dispatchId: d.id, driverId: `u-${x}`, wasBusy: false, status, createdAt: d.createdAt }));
  offers.splice(0, offers.length, ...said(c.declined, "declined"), ...said(c.missed, "expired"));
  let k = 0;
  const split: Split | null = c.split ? { loads: Object.entries(c.split).map(([code, n]) => ({ driverId: `u-${code}`, driverCode: code, orderIds: Array.from({ length: n }, () => `k${k++}`) })), left: Array.from({ length: c.left ?? 0 }, () => `k${k++}`) } : null;
  const options = optionsFrom(planFor(d), split);
  const judge = (action: Action | undefined, text: string) => {
    const wrong = [...problemsIn(d.id, text), ...lie(text, action), ...(c.says.test(text) ? [] : ["thiếu ý chính"]), ...(c.never?.test(text) ? ["khuyên mời người không nhận được"] : [])];
    return { action, doesRight: action === c.right, wrong, text };
  };
  const t0 = performance.now();
  const top = options[0];
  const algo = { ...judge(top.action, top.action === "wait" ? ruleBasedAnswer(d.id) : top.text), ms: performance.now() - t0 };
  [calls, failed, paced, models] = [0, 0, 0, []];
  const t = Date.now();
  const g = await askWithGraph(d.id, Q7, { options, quiet: true, think, models: TEST_MODELS, budgetMs: 240_000 });
  const graph = { ...judge(options.find((o) => o.key === g.choice)?.action, g.answer), ms: Date.now() - t - paced, fromAI: g.fromAI, calls, failed, model: models.at(-1) ?? null };
  out.push({ name: c.name, right: c.right, options: options.map((o) => o.action), algo, graph });
  writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
}
