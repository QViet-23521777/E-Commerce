import { writeFileSync } from "node:fs";
import { aiChooses, aiSplits } from "./ai-ways.js";
import { randomCases, scenes } from "./cases.js";
import { oldWay, optimiser, simulate, type Result, type Way } from "./sim.js";

const small = ["gan-day", "le-xa", "gap"];
const cases = [...randomCases(12), ...scenes().filter((s) => small.includes(s.name))];
const ways: [string, () => Way][] = [["cu", oldWay], ["thuat_toan", () => optimiser], ["ai_chon", () => aiChooses(false)], ["ai_chon_luon", () => aiChooses(true)], ["ai_tu_chia", aiSplits]];
const all: Record<string, Record<string, Result & { sec: number }>> = {};
const jobs = cases.flatMap((c) => ways.map((w) => ({ c, w })));
const worker = async () => {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const t = Date.now();
    try {
      const r = await simulate(j.c, j.w[1]());
      (all[j.c.name] ??= {})[j.w[0]] = { ...r, sec: (Date.now() - t) / 1000 };
    } catch (err) {
      console.log("lỗi", j.c.name, j.w[0], (err as Error).message.slice(0, 200));
    }
    writeFileSync(process.argv[2], JSON.stringify(all)); // dừng giữa chừng vẫn còn kết quả
  }
};
await Promise.all([1, 2, 3, 4].map(worker));
const whole = Object.values(all).filter((r) => Object.keys(r).length === ways.length);
console.log(`${whole.length} bài đủ cả năm cách`);
for (const [w] of ways) {
  const s = (f: (r: Result & { sec: number }) => number) => whole.reduce((n, r) => n + f(r[w]), 0);
  console.log(w.padEnd(13), `${s((r) => r.km).toFixed(0)} km, ${s((r) => r.trips)} chuyến, trễ ${s((r) => r.late)}, ${s((r) => r.lateMin).toFixed(0)} phút trễ, chờ TB ${(s((r) => r.wait) / whole.length).toFixed(0)}', hỏi AI ${s((r) => r.aiCalls)}, AI lỗi ${s((r) => r.aiErrors)}, sai ${s((r) => r.bad)}, ${s((r) => r.sec).toFixed(0)} giây`);
}
