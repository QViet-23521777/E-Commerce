import assert from "node:assert/strict";
import { test } from "node:test";
import { AiRest } from "./ai-rest.js";
import type { NextJob } from "./next-graph.js";
import { detailOf, nextPass, type Call } from "./next-pass.js";

const job = (o: Partial<NextJob> = {}): NextJob => ({
  dispatchId: "d1", hubId: "h1", count: 8, km: 30, spread: true, areas: { N: 4, S: 4 }, refusals: [], unread: [],
  options: [
    { kind: "areas", loads: [{ driverCode: "SP-1", count: 4, km: 9 }, { driverCode: "SP-2", count: 4, km: 9 }], left: 0, km: 18, waitMin: null, lenders: 0 },
    { kind: "borrow", loads: [], left: 0, km: 0, waitMin: null, lenders: 2 },
  ],
  ...o,
});
/** Máy chủ giả: mỗi lần GET lấy danh sách kế tiếp. */
const server = (lists: NextJob[][], status = 200) => {
  const posts: [string, unknown][] = [];
  let i = 0;
  const call = (async (method: string, path: string, body?: unknown) => {
    if (method === "GET") return { ok: true, status: 200, data: { jobs: lists[Math.min(i++, lists.length - 1)] } };
    posts.push([path, body]);
    return { ok: status === 200, status, data: {} };
  }) as Call;
  return { call, posts };
};
const noAI = { canRead: false, canChoose: false };

test("không bật AI: làm cách đứng đầu, ghi lý do cho kho", async () => {
  const s = server([[job()]]);
  assert.equal(await nextPass(s.call, noAI), 1);
  assert.deepEqual(s.posts, [["/dispatches/d1/next", { kind: "areas", detail: detailOf(job().options[0]) }]]);
});

test("đọc chữ xong thì lấy lại danh sách rồi mới chọn; không hiểu vẫn báo lại một lần", async () => {
  const unread = [{ offerId: "o1", text: "xa" }, { offerId: "o2", text: "???" }];
  const s = server([[job({ unread, options: [] })], [job()]]);
  const read = async (t: string) => (t === "xa" ? { reason: "far" as const, value: null, area: null } : null);
  assert.equal(await nextPass(s.call, { canRead: true, canChoose: false, read }), 1);
  assert.deepEqual(s.posts.map(([p]) => p), ["/offers/o1/reading", "/offers/o2/reading", "/dispatches/d1/next"]);
  assert.deepEqual(s.posts[1][1], { reason: null });
});

test("mỗi lần chỉ hỏi AI 3 câu, các lượt sau dùng cách đứng đầu", async () => {
  const s = server([Array.from({ length: 5 }, (_, i) => job({ dispatchId: `d${i}` }))]);
  await nextPass(s.call, {
    canRead: false, canChoose: true,
    choose: async () => ({ kind: "borrow", reason: "Kho hết người.", askedAI: true, fromAI: true }),
  });
  assert.deepEqual(s.posts.map(([, b]) => (b as { kind: string }).kind), ["borrow", "borrow", "borrow", "areas", "areas"]);
});

test("máy chủ bảo tình hình đã đổi thì bỏ qua", async () => {
  const s = server([[job()]], 409);
  assert.equal(await nextPass(s.call, noAI), 0);
});

test("AI hỏng 2 lần liền: nghỉ 15 phút, code làm thay ngay, sau đó gọi thử lại một lần", async () => {
  let now = 0;
  const rest = new AiRest(() => now);
  let calls = 0;
  let up = false;
  const choose = async () => {
    calls++;
    if (up) rest.worked(); else rest.failed();
    return up ? { kind: "borrow" as const, reason: null, askedAI: true, fromAI: true } : { kind: "areas" as const, reason: null, askedAI: true, fromAI: false };
  };
  const run = async () => {
    const s = server([Array.from({ length: 4 }, (_, i) => job({ dispatchId: `d${i}` }))]);
    await nextPass(s.call, { canRead: false, canChoose: true, choose, rest });
    return s.posts.map(([, b]) => (b as { kind: string }).kind);
  };
  assert.deepEqual(await run(), ["areas", "areas", "areas", "areas"]);
  assert.equal(calls, 2);
  now = 14 * 60_000;
  await run();
  assert.equal(calls, 2);
  now = 16 * 60_000;
  await run();
  assert.equal(calls, 3); // vẫn hỏng: nghỉ tiếp ngay
  now = 32 * 60_000;
  up = true;
  assert.deepEqual(await run(), ["borrow", "borrow", "borrow", "areas"]);
});

test("AI không trả lời thì câu gõ chữ được giữ lại, và chuyến vẫn đi khi AI nghỉ", async () => {
  const rest = new AiRest(() => 0);
  const read = async () => (rest.failed(), null);
  const s = server([[job({ unread: [{ offerId: "o1", text: "xa" }] })]]);
  const deps = { canRead: true, canChoose: true, read, rest, choose: async () => assert.fail("AI đang nghỉ") };
  assert.equal(await nextPass(s.call, deps), 0); // mới hỏng một lần: đợi lần sau
  assert.equal(await nextPass(s.call, deps), 1);
  assert.deepEqual(s.posts.map(([p]) => p), ["/dispatches/d1/next"]);
});
