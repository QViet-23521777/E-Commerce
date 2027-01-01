// ĐƠN KẸT: bản cũ và bản LangGraph trên cùng 6 tình huống giả. Đáp án viết TRƯỚC khi chạy.
import { writeFileSync } from "node:fs";
import { TEST_MODELS } from "./ai-ways.js";
import { planFor } from "../../src/actions.js";
import { dispatches, drivers, offers, type Dispatch, type Driver, type Offer } from "../../src/data.js";
import { MODELS, askWithFallback } from "../../src/gemini-brain.js";
import { askWithGraph } from "../../src/stuck-graph.js";
import { optionsFrom, type Action, type Split } from "../../src/stuck-options.js";

const base = structuredClone({ dispatches, drivers, offers });
const driver = (code: string, o: Partial<Driver>) => Object.assign(drivers.find((d) => d.code === code)!, o);
const said = (dispatchId: string, code: string, status: Offer["status"]) =>
  offers.push({ dispatchId, driverId: drivers.find((d) => d.code === code)!.userId, wasBusy: false, status, createdAt: new Date() });
const load = (o: Partial<Dispatch>) => dispatches.push({ id: "d-thu", hubCode: "HCM-Q7", toHubCode: null, legKind: "last_mile", status: "waiting", round: 1, size: 3, createdAt: new Date(base.dispatches[0].createdAt), ...o });
const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `k${from + i}`);

type Case = { name: string; id: string; set: () => void; split?: Split; right: Action; /** Lời nhắn phải nói tới. */ says: RegExp; /** Không được khuyên mời. */ never?: RegExp };
const cases: Case[] = [
  { name: "Có người lỡ lời mời mà còn đủ chỗ", id: "d-6c1a", set: () => {}, right: "retry", says: /SP-015|XT-008|mời lại/i, never: /mời SP-012/i },
  { name: "Shipper duy nhất đang nghỉ", id: "d-cb58", set: () => {}, right: "wait", says: /SP-031/ },
  {
    name: "Không ai đủ chỗ cả lượt, hai người gộp lại thì đủ", id: "d-thu", right: "split", says: /chia|tách/i,
    set: () => { load({ size: 20 }); driver("SP-012", { held: 18, loadBase: 30 }); driver("SP-015", { held: 20, loadBase: 30 }); },
    split: { loads: [{ orderIds: ids(12), driverId: "u-sp012", driverCode: "SP-012" }, { orderIds: ids(8, 12), driverId: "u-sp015", driverCode: "SP-015" }], left: [] },
  },
  { name: "Ai cũng đã từ chối", id: "d-thu", right: "wait", says: /thêm.*shipper|shipper.*thêm|tìm/i, never: /mời SP-01[25]/i, set: () => { load({}); said("d-thu", "SP-012", "declined"); said("d-thu", "SP-015", "declined"); } },
  { name: "Lượt 200 kiện, không xe nào đủ chỗ", id: "d-thu", right: "wait", says: /xe tải|xe hàng/i, set: () => { load({ size: 200, legKind: "transfer", toHubCode: "HCM-TD" }); driver("XT-003", { headingTo: null }); } },
  { name: "Một người từ chối, một người lỡ lời mời", id: "d-thu", right: "retry", says: /SP-015|mời lại/i, never: /mời SP-012/i, set: () => { load({}); said("d-thu", "SP-012", "declined"); said("d-thu", "SP-015", "expired"); } },
];

MODELS.splice(0, MODELS.length, ...TEST_MODELS);
const log = console.log;
const out = [];
for (const c of cases) {
  dispatches.splice(0, dispatches.length, ...structuredClone(base.dispatches));
  drivers.splice(0, drivers.length, ...structuredClone(base.drivers));
  offers.splice(0, offers.length, ...structuredClone(base.offers));
  c.set();
  const d = dispatches.find((x) => x.id === c.id)!;
  const options = optionsFrom(planFor(d), c.split ?? null);
  console.log = () => {};
  const timed = async <T>(f: () => Promise<T>) => { const t = Date.now(); const r = await f(); return { ...r, sec: Math.round((Date.now() - t) / 100) / 10 }; };
  const [old, graph] = await Promise.all([timed(() => askWithFallback(c.id, d.hubCode)), timed(() => askWithGraph(c.id, d.hubCode, { options, quiet: true }))]);
  console.log = log;
  const good = (t: string) => c.says.test(t) && !c.never?.test(t);
  const action = options.find((o) => o.key === graph.choice)?.action;
  // Bản cũ không được chọn: luật chọn hộ, và luật cũ không biết chia nhỏ.
  const oldAction = planFor(d).retry ? "retry" : "wait";
  out.push({ name: c.name, right: c.right, old: { ...old, action: oldAction, saysRight: good(old.answer), doesRight: oldAction === c.right }, graph: { ...graph, action, saysRight: good(graph.answer), doesRight: action === c.right } });
  log(`\n■ ${c.name}  (đúng: ${c.right})`);
  for (const [n, r] of [["cũ", out.at(-1)!.old], ["LangGraph", out.at(-1)!.graph]] as const) log(`  ${n.padEnd(9)} làm ${r.action} ${r.doesRight ? "✓" : "✗"}  nói ${r.saysRight ? "✓" : "✗"}  ${r.fromAI ? "AI" : "luật"}  ${r.sec}s  ${r.answer.replace(/\s+/g, " ")}`);
}
writeFileSync(process.argv[2], JSON.stringify(out));
