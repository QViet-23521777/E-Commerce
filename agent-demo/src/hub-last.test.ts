import assert from "node:assert/strict";
import { test } from "node:test";
import { AiRest } from "./ai-rest.js";
import { chooseOption, describeJob, type Job } from "./choose-graph.js";
import { HubLast } from "./hub-last.js";
import { planLate, turnOf, waitFor, type LateParcel } from "./late.js";
import { takenByNext } from "./next-pass.js";
import { askWithGraph } from "./stuck-graph.js";

const MIN = 60_000;

test("kho chỉ được nhắn khi hết cách: làm được gì thì chờ 15 phút đã", () => {
  let now = 0;
  const h = new HubLast(() => now);
  const nothing = { acted: false, retryLater: false };
  assert.equal(h.shouldTell("a", nothing, false), true, "không có gì để làm thì nhắn ngay");
  assert.equal(h.shouldTell("a", nothing, true), false, "còn đang hỏi người chở");
  assert.equal(h.shouldTell("a", { acted: false, retryLater: true }, false), false);
  assert.equal(h.shouldTell("a", { acted: true, retryLater: false }, false), false);
  now = 14 * MIN;
  assert.equal(h.shouldTell("a", nothing, false), false);
  assert.equal(h.shouldTell("b", nothing, false), true);
  now = 15 * MIN;
  assert.equal(h.shouldTell("a", nothing, false), true);
});

test("đơn muộn: nhắc người chở trước, hết thời gian đi đường mới tới kho", () => {
  const now = Date.parse("2027-01-01T10:00:00Z");
  const p = (o: Partial<LateParcel> = {}): LateParcel => ({ orderId: "o", hubId: "h", status: "at_hub", daysLate: 1, mode: "last_mile", attempts: 0, driverCode: null, driverDone: false, driverToldAt: null, dispatch: null, ...o });
  const turn = (o: Partial<LateParcel>, seen = 0, auto = true) => turnOf(p(o), seen, auto, now);
  const ago = (min: number) => new Date(now - min * MIN).toISOString();
  assert.equal(turn({ driverCode: "SP-1" }), "driver");
  // Gần thì báo sớm, xa thì chờ lâu; không biết đường thì 2 giờ.
  const told = (min: number, need: number | null, nowMin: number | null = need) => turn({ driverCode: "SP-1", driverToldAt: ago(min), driverToldMin: need, driverMin: nowMin });
  assert.deepEqual([told(27, 10), told(28, 10)], ["wait", "hub"]);
  assert.deepEqual([told(170, 120), told(171, 120)], ["wait", "hub"]);
  // Tới hạn: đang tới gần thì chờ thêm, đứng yên hay đi xa hơn thì báo.
  assert.deepEqual([told(171, 120, 60), told(171, 120, 61), told(171, 120, 150), told(342, 120, 5)], ["wait", "hub", "hub", "hub"]);
  assert.equal(waitFor({ driverToldMin: 3000, driverMin: 100 }), 1200);
  assert.match(planLate([p({ driverCode: "SP-1", driverToldAt: ago(60), driverToldMin: 20, driverMin: 18 })])[0].detail, /Đã nhắc mà chưa xong, còn khoảng 18 phút đường\.$/);
  assert.equal(turn({ driverCode: "SP-1", driverToldAt: ago(119) }), "wait");
  assert.equal(turn({ driverCode: "SP-1", driverToldAt: ago(120) }), "hub");
  assert.equal(turn({ driverCode: "SP-1", driverDone: true }), "hub", "chỉ kho quét được");
  assert.equal(turn({ status: "in_customs" }), "hub");
  assert.equal(turn({ dispatch: "waiting" }), "wait");
  assert.equal(turn({}), "wait");
  assert.equal(turn({}, 30 * MIN), "hub");
  assert.equal(turn({}, 0, false), "hub", "không bật tự giao");
  assert.equal(turn({ attempts: 3 }), "hub");
  assert.equal(turn({ mode: "air" }), "hub");
});

test("lượt còn cách ở bước tiếp theo, hay đang chờ người hẹn, thì agent đơn kẹt không đụng", async () => {
  const data = { jobs: [{ dispatchId: "a", options: [{}] }, { dispatchId: "b", options: [] }] as never, resting: ["c"] };
  assert.deepEqual([...(await takenByNext(async () => ({ data })))], ["a", "c"]);
  assert.equal((await takenByNext(async () => { throw new Error("mạng"); })).size, 0);
});

test("agent nào gặp AI hỏng cũng báo chung một chỗ", async () => {
  const rest = new AiRest(() => 0);
  const think = async () => { throw Object.assign(new Error("x"), { name: "TimeoutError" }); };
  const load = { orderIds: ["o"], driverId: "u", driverCode: "SP-1", km: 1, minutes: 1, late: 0, said: { reason: "many", value: 5 } };
  const job: Job = { hubId: "h", hubName: "K", legKind: "last_mile", toHubName: null, count: 1, clear: false, rest: [], later: [], options: [1, 2].map(() => ({ kind: "x", km: 1, late: 0, lateMin: 0, loads: [load] })) };
  assert.match(describeJob(job), /vừa từ chối vì kêu nhiều quá, nhận được 5 kiện/);
  await chooseOption(job, { think, models: ["m"], rest });
  const r = await askWithGraph("d-6c1a", "HCM-Q7", { think, models: ["m"], quiet: true, rest });
  assert.deepEqual([r.fromAI, rest.fails, rest.resting()], [false, 2, true]);
  // Đang nghỉ thì watch.ts đưa danh sách mô hình rỗng: không gọi, không tính là hỏng thêm.
  await askWithGraph("d-6c1a", "HCM-Q7", { models: [], quiet: true, rest });
  assert.equal(rest.fails, 2);
});
