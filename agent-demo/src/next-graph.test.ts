import assert from "node:assert/strict";
import { test } from "node:test";
import { AiRest } from "./ai-rest.js";
import { chooseNext, describeNext, masked, readText, type NextJob } from "./next-graph.js";

const job = (kinds: NextJob["options"][number]["kind"][] = ["areas", "smaller", "borrow"]): NextJob => ({
  dispatchId: "d-1", hubId: "h-1", count: 8, km: 31, spread: true, areas: { N: 3, E: 3, S: 2 },
  refusals: [{ driverCode: "SP-1", reason: "many", value: 4, area: null, verdict: "spread", usual: 10 }], unread: [],
  options: kinds.map((kind) => ({ kind, loads: [{ driverCode: "SP-1", count: 3, km: 12 }], left: 0, km: 12, waitMin: 15, lenders: 2 })),
});
const says = (x: unknown) => async () => ({ role: "model", parts: [{ text: typeof x === "string" ? x : JSON.stringify(x) }] });

test("AI chọn cách khác thì dùng cách đó, kèm lý do", async () => {
  assert.deepEqual(await chooseNext(job(), { think: says({ ma: "C", ly_do: "Kho hết người." }), models: ["m"] }), { kind: "borrow", reason: "Kho hết người.", askedAI: true, fromAI: true });
});
test("AI chọn bậy, lỗi, hoặc hết giờ thì dùng cách đầu", async () => {
  for (const think of [says({ ma: "Z" }), says("xin chào"), async () => { throw Object.assign(new Error("x"), { name: "TimeoutError" }); }]) {
    const c = await chooseNext(job(), { think, models: ["m"] });
    assert.deepEqual([c.kind, c.fromAI, c.reason], ["areas", false, null]);
  }
});
test("một cách, hoặc tắt AI: không gọi AI", async () => {
  const think = async () => assert.fail("không được gọi");
  assert.equal((await chooseNext(job(["wait"]), { think })).kind, "wait");
  assert.equal((await chooseNext(job(), { think, allowAI: false })).kind, "areas");
});
test("AI thấy kết quả kiểm tra, không thấy mã lượt hay mã kho", () => {
  const text = describeNext(job());
  assert.match(text, /rải nhiều hướng/);
  assert.match(text, /thường nhận 10 kiện/);
  assert.doesNotMatch(text, /d-1|h-1/);
});
test("đọc lý do gõ chữ, số dài bị che, đọc vô lý thì bỏ", async () => {
  let seen = "";
  const think = (x: unknown) => async (r: any) => ((seen = r.contents[0].parts[0].text), says(x)());
  assert.deepEqual(await readText("lấy 5 thôi, gọi 0901 234 567", 12, { think: think({ ly_do: "many", so: 5, huong: "none" }), models: ["m"] }), { reason: "many", value: 5, area: null });
  assert.doesNotMatch(seen, /0901|567/);
  assert.equal(masked("12 đơn, 30 phút"), "12 đơn, 30 phút");
  assert.deepEqual(await readText("x", 12, { think: think({ ly_do: "later", so: 20, huong: "none" }), models: ["m"] }), { reason: "later", value: 30, area: null });
  for (const bad of [{ ly_do: "many", so: 12 }, { ly_do: "many", so: 0 }, { ly_do: "direction", huong: "none" }, { ly_do: "unknown" }, "?"]) assert.equal(await readText("x", 12, { think: think(bad), models: ["m"] }), null);
});

test("AI không trả lời được tính là AI hỏng, trả lời được thì xoá", async () => {
  const rest = new AiRest(() => 0);
  const none = async () => { throw Object.assign(new Error("hết lượt"), { name: "TimeoutError" }); };
  await chooseNext(job(), { think: none, models: ["m", "n"], rest });
  assert.deepEqual([rest.fails, rest.resting()], [1, false]);
  await chooseNext(job(), { think: says({ ma: "A", ly_do: "x" }), models: ["m"], rest });
  await readText("x", 12, { think: none, models: ["m"], rest });
  assert.equal(rest.resting(), false);
  await readText("x", 12, { think: none, models: ["m"], rest });
  assert.equal(rest.resting(), true);
});
