// npx tsx --env-file-if-exists=.env scripts/compare/run-reason.ts <seed,seed> <file|-> [cách=cu,tin,kiem,chu,ai]
import { writeFileSync } from "node:fs";
import { runLoop } from "../../src/stuck-loop.js";
import { byCode, newUse } from "./loop-ways.js";
import { Sim3, byReason, reasonCases, type How } from "./reason-world.js";
const [seeds, file, ways = "cu,tin,kiem"] = process.argv.slice(2);
const MODEL = process.env.LOOP_MODEL ?? "gemma-4-26b-a4b-it";
let slot = 0;
const turn = async () => { slot = Math.max(Date.now(), slot + 4_300); await new Promise((r) => setTimeout(r, slot - Date.now())); };
const jobs = seeds.split(",").map(Number).flatMap((seed) => reasonCases(seed).flatMap((c) => ways.split(",").map((way) => ({ seed, c, way }))));
const rows: any[] = [];
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const w = new Sim3(j.c, j.seed, j.way !== "cu"), use = { ...newUse(), reads: 0, readOk: 0, picks: [] as string[] }, t = performance.now();
    await runLoop(w, j.way === "cu" ? byCode(w, true) : byReason(w, use, j.way as How, MODEL, turn));
    rows.push({ ...w.score(), ...use, lent: w.lent, borrowKm: w.borrowKm, total_ms: performance.now() - t, name: j.c.name, set: j.c.set, seed: j.seed, way: j.way });
    if (file !== "-") writeFileSync(file, JSON.stringify(rows));
  }
}));
for (const set of ["cũ", "ai cũng từ chối", "đơn tản", ""]) {
  console.log(`\n${set || "TẤT CẢ"}`);
  for (const way of ways.split(",")) {
    const r = rows.filter((x) => x.way === way && (!set || x.set === set)), s = (k: string) => r.reduce((n, x) => n + x[k], 0);
    console.log(way.padEnd(5), `giao ${s("delivered")}/${s("total")}, hết ${r.filter((x) => x.delivered === x.total).length}/${r.length}, ${s("km").toFixed(0)} km, ${s("trips")} chuyến, trễ ${s("late")} (${s("lateMin").toFixed(0)}'), phiền ${s("bothers")}, chặn ${s("blocked")}, cp ${(s("cost") / r.length).toFixed(1)}, mượn ${s("lent")}, AI ${s("calls")} (đọc ${s("readOk")}/${s("reads")}, chọn ${s("asked")}, khác ${s("differs")}, lỗi ${s("failed")}) ${(s("ms") / Math.max(1, s("calls")) / 1000).toFixed(1)}s`);
  }
}
if (process.env.CHI_TIET) for (const x of rows.filter((x) => x.way === process.env.CHI_TIET && (process.env.CA ? x.name.includes(process.env.CA) : x.delivered < x.total))) console.log(`\n■ ${x.name} s${x.seed} ${x.delivered}/${x.total} cp ${x.cost.toFixed(0)}\n  ` + x.log.join("\n  "));
