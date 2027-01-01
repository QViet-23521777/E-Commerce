// So ba cách xử lý đơn kẹt nhiều bước:  npx tsx --env-file-if-exists=.env scripts/compare/run-loop.ts <seed,seed> <kết quả.json> [lần=1] [ca=1,2,..] [cách=code,hoc,ai,both]
import { writeFileSync } from "node:fs";
import { runLoop } from "../../src/stuck-loop.js";
import { Sim, cases, type Score } from "./loop-world.js";
import { byAI, byBoth, byCode, newUse, type Use } from "./loop-ways.js";
const [seeds, file, times = "1", only = "", ways = "code,hoc,ai,both"] = process.argv.slice(2);
export type Row = Score & Use & { name: string; seed: number; time: number; way: string; steps: number };
const jobs = seeds.split(",").map(Number).flatMap((seed) => cases(seed).flatMap((c, i) => (only && !only.split(",").includes(String(i + 1)) ? [] : Array.from({ length: Number(times) }, (_, time) => ways.split(",").map((way) => ({ seed, c, time, way }))).flat())));
const rows: Row[] = [];
const worker = async () => {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const w = new Sim(j.c, j.seed);
    const use = newUse();
    const t = performance.now();
    const { steps } = await runLoop(w, j.way === "code" || j.way === "hoc" ? byCode(w, j.way === "hoc") : j.way === "ai" ? byAI(w, use) : byBoth(w, use));
    if (j.way === "code" || j.way === "hoc") use.ms = performance.now() - t;
    rows.push({ ...w.score(), ...use, name: j.c.name, seed: j.seed, time: j.time, way: j.way, steps });
    if (file !== "-") writeFileSync(file, JSON.stringify(rows));
  }
};
await Promise.all(Array.from({ length: 8 }, worker));
for (const way of ways.split(",")) {
  const r = rows.filter((x) => x.way === way);
  const s = (f: (x: Row) => number) => r.reduce((n, x) => n + f(x), 0);
  console.log(way.padEnd(5), `${r.length} lượt, giao ${s((x) => x.delivered)}/${s((x) => x.total)}, ${s((x) => x.km).toFixed(0)} km, ${s((x) => x.trips)} chuyến, trễ ${s((x) => x.late)}, phiền ${s((x) => x.bothers)}, chặn ${s((x) => x.blocked)}, chi phí TB ${(s((x) => x.cost) / r.length).toFixed(1)}, xong TB ${(s((x) => x.done) / r.length).toFixed(0)}', AI ${s((x) => x.calls)} lỗi ${s((x) => x.failed)} khác ${s((x) => x.differs)}, tính TB ${(s((x) => x.ms) / r.length).toFixed(0)} ms`);
}
if (process.env.CHI_TIET) for (const x of rows.sort((a, b) => (a.name < b.name ? -1 : 1))) console.log(`\n■ ${x.name} [${x.way}] giao ${x.delivered}/${x.total} ${x.km.toFixed(0)}km ${x.trips}ch trễ ${x.late} phiền ${x.bothers} cp ${x.cost.toFixed(0)}\n  ` + x.log.join("\n  "));
