import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, mock, test } from "node:test";
import { ApiError } from "@google/genai";
import { chooseOption, describeJob, type Job, type Load } from "./choose-graph.js";
import type { Think } from "./stuck-graph.js";

process.env.TRACKING_AGENT_URL = "http://test";
process.env.AGENT_SECRET = "s";
const { plannedPass, resetPlanned } = await import("./planned-dispatch.js");
const { dispatchPass } = await import("./auto-dispatch.js");

const load = (driverId: string, ids: string[], o: Partial<Load> = {}): Load => ({ orderIds: ids, driverId, driverCode: driverId.toUpperCase(), km: 5, minutes: 30, late: 0, ...o });
const job = (o: Partial<Job> = {}): Job => ({
  hubId: "hub-bi-mat", hubName: "Kho Quận 7", legKind: "last_mile", toHubName: null, count: 2, clear: false, rest: [], later: [],
  options: [
    { kind: "balanced", km: 10, late: 1, lateMin: 9, loads: [load("sp1", ["don-1", "don-2"])] },
    { kind: "on_time", km: 11, late: 0, lateMin: 0, loads: [load("sp1", ["don-1"]), load("sp2", ["don-2"])] },
  ],
  ...o,
});
const says = (t: string): Think & { n: number } => Object.assign(async () => { f.n++; return { role: "model", parts: [{ text: t }] }; }, { n: 0 }) as never;
let f: { n: number };
const choose = async (j: Job, t: string, o = {}) => ((f = { n: 0 }), { c: await chooseOption(j, { think: says(t), models: ["m"], ...o }), n: f.n });

/** Máy chủ giả: trả lời theo đường dẫn, ghi lại những gì được gửi. */
let sent: { path: string; body: any }[] = [];
let answer: (path: string, body: any) => { status: number; body?: unknown } = () => ({ status: 500 });
beforeEach(() => {
  sent = [];
  resetPlanned();
  mock.method(console, "log", () => {});
  mock.method(globalThis, "fetch", async (url: string, init: any) => {
    const path = String(url).replace("http://test/internal/agent", "");
    const body = init.body ? JSON.parse(init.body) : undefined;
    sent.push({ path, body });
    const r = answer(path, body);
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status });
  });
});
afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  delete process.env.AGENT_PLANNER;
});
const posts = () => sent.filter((s) => s.path === "/dispatches").map((s) => s.body);
const ok = (jobs: Job[], parcels: string[] = []) => (path: string, body: any) =>
  path === "/plans" ? { status: 200, body: { data: { jobs } } }
  : path === "/queue" ? { status: 200, body: { data: { parcels: parcels.map((orderId) => ({ orderId, hubId: "h", toHubId: null, legKind: "last_mile", points: [], shop: null })), waiting: [], loading: [] } } }
  : { status: 201, body: { data: { status: "offering", offeredTo: body.preferredDriverId ?? null } } };

test("một phương án rõ ràng thì không gọi AI", async () => {
  assert.deepEqual(await choose(job({ clear: true }), "{}"), { c: { index: 0, reason: null, askedAI: false, fromAI: false }, n: 0 });
  assert.equal((await choose(job(), "{}", { allowAI: false })).n, 0);
});
test("gần bằng nhau thì hỏi một lần và làm theo; trả lời bậy hay lỗi thì dùng phương án đứng đầu", async () => {
  const good = await choose(job(), '{"ma":"B","ly_do":"Không đơn nào trễ (tốt)."}');
  assert.deepEqual(good, { c: { index: 1, reason: "Không đơn nào trễ tốt.", askedAI: true, fromAI: true }, n: 1 });
  // Kho không thấy các phương án nên câu nhắc tới chúng bị bỏ, lựa chọn vẫn giữ.
  assert.deepEqual((await choose(job(), '{"ma":"B","ly_do":"Phương án B ngắn hơn A."}')).c, { index: 1, reason: null, askedAI: true, fromAI: true });
  for (const t of ['{"ma":"Z","ly_do":""}', "phương án B", "", "null"]) assert.deepEqual((await choose(job(), t)).c, { index: 0, reason: null, askedAI: true, fromAI: false }, t);
  for (const e of [new ApiError({ status: 503, message: "" }), new ApiError({ status: 400, message: "" })]) {
    const c = await chooseOption(job(), { models: ["m"], think: async () => { throw e; } });
    assert.deepEqual([c.index, c.fromAI], [0, false]);
  }
});
test("AI chỉ thấy mã người chở và số liệu", () => {
  const t = describeJob(job());
  assert.match(t, /SP1 2 kiện, 5 km/);
  for (const s of ["don-1", "hub-bi-mat", "sp1"]) assert.ok(!t.includes(s), s);
});
test("gửi từng chuyến cho đúng người; mỗi người một chuyến; kiện đang nghỉ chờ thì bỏ qua", async () => {
  answer = ok([job({ clear: true, options: [job().options[1]] }), job({ clear: true, options: [{ kind: "balanced", km: 1, late: 0, lateMin: 0, loads: [load("sp2", ["don-3"])] }] })]);
  const p = await plannedPass(() => false);
  assert.equal(p.sent, 2);
  assert.deepEqual(posts().map((b) => [b.orderIds, b.preferredDriverId]), [[["don-1"], "sp1"], [["don-2"], "sp2"]]);
  sent = [];
  assert.equal((await plannedPass((id) => id === "don-1")).sent, 1);
});
test("máy chủ báo 409 thì lần sau tính lại, lỗi khác thì cho kiện nghỉ", async () => {
  const base = ok([job({ clear: true })]);
  for (const [status, refused] of [[409, []], [400, ["don-1", "don-2"]]] as const) {
    answer = (p, b) => (p === "/dispatches" ? { status } : base(p, b));
    assert.deepEqual((await plannedPass(() => false)).refused, refused);
  }
});
test("chưa ai còn chỗ: giữ trong hàng chờ, quá 2 giờ thì giao theo cách cũ", async () => {
  mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  answer = ok([job({ options: [], later: ["x"], rest: ["khong-ghim"] })]);
  assert.deepEqual((await plannedPass(() => false)).oldWay, ["khong-ghim"]);
  mock.timers.tick(119 * 60_000);
  assert.deepEqual((await plannedPass(() => false)).oldWay, ["khong-ghim"]);
  mock.timers.tick(61_000);
  assert.deepEqual((await plannedPass(() => false)).oldWay, ["khong-ghim", "x"]);
});
test("máy chủ chưa có đường mới, lỗi, hay trả bậy: cả lần đó giao theo cách cũ", async () => {
  process.env.AGENT_PLANNER = "1";
  for (const bad of [{ status: 404 }, { status: 500 }, { status: 200, body: { data: { jobs: [{}] } } }, { status: 200, body: {} }]) {
    sent = [];
    const base = ok([], ["a", "b"]);
    answer = (p, b) => (p === "/plans" ? bad : base(p, b));
    assert.equal((await dispatchPass()).sent, 2, JSON.stringify(bad));
  }
  answer = ok([job({ options: [], rest: ["a"], later: ["b"] })], ["a", "b"]);
  sent = [];
  await dispatchPass();
  assert.deepEqual(posts().map((b) => b.orderIds), [["a"]]);
});
test("tắt công tắc: không hỏi phương án, không nạp LangGraph", async () => {
  answer = ok([job()], ["a"]);
  await dispatchPass();
  assert.deepEqual(sent.map((s) => s.path), ["/queue", "/dispatches"]);
  // Nạp với thư viện bị chặn: tệp nào nạp LangGraph lúc khởi động sẽ làm lệnh này lỗi.
  const block = `import { registerHooks } from "node:module"; registerHooks({ resolve(s, c, n) { if (s.startsWith("@langchain")) throw new Error("đã nạp " + s); return n(s, c); } });
    for (const f of ["auto-dispatch", "stuck-options", "gemini-brain", "actions", "planned-dispatch"]) await import("./src/" + f + ".ts"); console.log("sạch");`;
  assert.match(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", block], { encoding: "utf8" }), /sạch/);
});
