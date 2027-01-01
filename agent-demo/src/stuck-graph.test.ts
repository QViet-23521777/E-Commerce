import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, type Content } from "@google/genai";
import { planFor } from "./actions.js";
import { dispatches } from "./data.js";
import { ruleBasedAnswer } from "./checks.js";
import { askWithGraph, type Think } from "./stuck-graph.js";
import { optionsFrom } from "./stuck-options.js";

const text = (t: string): Content => ({ role: "model", parts: [{ text: t }] });
const call = (name: string, args = {}): Content => ({ role: "model", parts: [{ functionCall: { name, args } }] });
const busy = () => new ApiError({ status: 503, message: "bận" });
/** Mô hình đóng sẵn vai: mỗi lần được hỏi thì trả lời câu kế tiếp. */
const actor = (lines: (Content | Error)[]) => {
  const seen: Parameters<Think>[0][] = [];
  const think: Think = async (req) => {
    seen.push(structuredClone(req));
    const line = lines[Math.min(seen.length - 1, lines.length - 1)];
    if (line instanceof Error) throw line;
    return line;
  };
  return { think, seen };
};
const ask = (lines: (Content | Error)[], o = {}) => {
  const a = actor(lines);
  return askWithGraph("d-6c1a", "HCM-Q7", { think: a.think, models: ["m1", "m2"], quiet: true, ...o }).then((r) => ({ ...r, seen: a.seen }));
};
const GOOD = "Đơn này cần xe đi Đồng Nai, XT-008 chở được nhưng đang tắt nhận việc, bạn nhắn thử xem.";
const stuck = dispatches[0];
const split = { loads: [{ orderIds: ["o1", "o2"], driverId: "u1", driverCode: "SP-012" }, { orderIds: ["o3"], driverId: "u2", driverCode: "SP-015" }], left: [] };

test("dùng công cụ rồi trả lời; kết quả công cụ được gửi lại cho mô hình", async () => {
  const r = await ask([call("xem_luot_giao", { dispatch_id: "d-6c1a" }), text(GOOD)]);
  assert.deepEqual([r.answer, r.fromAI, r.steps], [GOOD, true, 2]);
  const back = r.seen[1].contents.at(-1)!.parts![0].functionResponse!;
  assert.equal(back.name, "xem_luot_giao");
  assert.equal((back.response as any).output.so_kien, 12);
});
test("công cụ lạ thì báo lỗi cho mô hình, không dừng", async () => {
  const r = await ask([call("xoa_database"), text(GOOD)]);
  assert.match(JSON.stringify(r.seen[1].contents.at(-1)), /Không có công cụ/);
  assert.equal(r.fromAI, true);
});
test("mô hình lỗi thì đổi mô hình và làm lại từ đầu; hết mô hình thì theo luật", async () => {
  const r = await ask([call("xem_luot_giao", { dispatch_id: "d-6c1a" }), busy(), text(GOOD)]);
  assert.equal(r.fromAI, true);
  assert.deepEqual(r.seen.map((s) => [s.model, s.contents.length]), [["m1", 1], ["m1", 3], ["m2", 1]]);
  const none = await ask([busy()]);
  assert.deepEqual([none.fromAI, none.answer, none.seen.length], [false, ruleBasedAnswer("d-6c1a"), 2]);
});
test("trả lời rỗng cũng là lỗi; khoá sai thì dừng hẳn", async () => {
  assert.equal((await ask([{ role: "model", parts: [] }])).fromAI, false);
  await assert.rejects(ask([new ApiError({ status: 400, message: "khoá sai" })]));
});
test("không bao giờ chạy mãi: hết bước hoặc hết giờ thì theo luật", async () => {
  const r = await ask([call("xem_luot_giao", { dispatch_id: "d-6c1a" })]);
  assert.deepEqual([r.fromAI, r.seen.length], [false, 8]);
  assert.equal((await ask([text(GOOD)], { budgetMs: 0 })).seen.length, 0);
});
test("lời khuyên sai được sửa một lần; vẫn sai thì theo luật", async () => {
  const bad = text("Bạn mời SP-999 nhé.");
  const fixed = await ask([bad, text(GOOD)]);
  assert.deepEqual([fixed.answer, fixed.seen.length], [GOOD, 2]);
  assert.match(JSON.stringify(fixed.seen[1].contents.at(-1)), /SP-999/);
  const still = await ask([bad]);
  assert.deepEqual([still.fromAI, still.seen.length], [false, 2]);
  // SP-012 đã từ chối: khuyên mời thì sai, nhắc kèm lý do thì đúng.
  assert.equal((await ask([text("Bạn mời SP-012 nhé.")])).fromAI, false);
  assert.equal((await ask([text("SP-012 đã từ chối nên bạn tìm thêm xe tải.")])).fromAI, true);
});
test("chọn phương án: đúng chữ thì nhận, sai chữ thì báo lại, không chọn thì dùng cách đứng đầu", async () => {
  const options = optionsFrom(planFor(stuck), split);
  assert.deepEqual(options.map((o) => [o.key, o.action]), [["A", "split"], ["B", "retry"], ["C", "wait"]]);
  const r = await ask([call("tinh_phuong_an"), call("chon_phuong_an", { ma: "Z" }), call("chon_phuong_an", { ma: "B" }), text(GOOD)], { options });
  assert.deepEqual([r.choice, r.fromAI], ["B", true]);
  assert.match(JSON.stringify(r.seen[2].contents.at(-1)), /Không có cách Z/);
  assert.ok(!JSON.stringify(r.seen).includes('"o1"') && !JSON.stringify(r.seen).includes('"u1"'), "mã đơn và mã người dùng không tới AI");
  const no = await ask([text(GOOD)], { options });
  assert.deepEqual([no.choice, no.fromAI, no.answer], ["A", false, options[0].text]);
});
test("nhắc tới người mà cách đã chọn sắp nhắn thì không bị coi là sai", async () => {
  const options = optionsFrom({ retry: null, ask: planFor(stuck).ask, needsMore: null }, null);
  const code = planFor(stuck).ask[0].code;
  assert.ok(options[0].text.includes(code));
  const r = await ask([call("chon_phuong_an", { ma: "A" }), text(`Mình đã nhắn ${code} chở giúp đơn này.`)], { options });
  assert.deepEqual([r.fromAI, r.seen.length], [true, 2]);
  assert.equal((await ask([call("chon_phuong_an", { ma: "A" }), text("Mình đã nhắn SP-012 chở giúp đơn này.")], { options })).fromAI, false);
});
test("chỉ chia nhỏ khi chở được hết", () => {
  const plan = { retry: null, ask: [], needsMore: null };
  assert.deepEqual(optionsFrom(plan, { ...split, left: ["o4"] }).map((o) => o.action), ["wait"]);
  assert.deepEqual(optionsFrom(plan, null).map((o) => o.action), ["wait"]);
});
