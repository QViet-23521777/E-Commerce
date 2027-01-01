// npx tsx --env-file-if-exists=.env scripts/compare/run-more.ts <seed,seed> <file|-> [bộ câu=thu|cham] [cách=hoc,muon,hoi-code,hoi-ai,hoi-dung,...]
import { writeFileSync } from "node:fs";
import { runLoop } from "../../src/stuck-loop.js";
import { byCode, newUse } from "./loop-ways.js";
import { Sim2, allCases, type Set_ } from "./more-world.js";
import { byMore, readByAI, readByCode, readTruth, sameReading, type Reader } from "./more-ways.js";
const [seeds, file, set = "thu", ways = "hoc,muon,hoi-code,code+muon,dung+muon"] = process.argv.slice(2);
const WAYS: Record<string, { reader?: Reader; borrow: boolean } | null> = { hoc: null, muon: { borrow: true }, "hoi-code": { reader: readByCode, borrow: false }, "hoi-ai": { reader: readByAI, borrow: false }, "code+muon": { reader: readByCode, borrow: true }, "ai+muon": { reader: readByAI, borrow: true }, "dung+muon": { reader: readTruth, borrow: true } };
const jobs = seeds.split(",").map(Number).flatMap((seed) => allCases(seed).flatMap((c, i) => ways.split(",").map((way) => ({ seed, c, i, way }))));
const rows: any[] = [];
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const w = new Sim2(j.c, j.seed, set as Set_), use = newUse(), seen: any[] = [], t = performance.now();
    const { steps } = await runLoop(w, WAYS[j.way] ? byMore(w, use, { ...WAYS[j.way]!, seen }) : byCode(w, true));
    rows.push({ ...w.score(), ...use, ...w.saved, total_ms: performance.now() - t, name: j.c.name, hard: j.i >= 12, seed: j.seed, way: j.way, steps, seen: seen.map((x) => ({ text: x.a.text, truth: x.a.truth, r: x.r, ok: x.r ? sameReading(x.r, x.a) : false })) });
    if (file !== "-") writeFileSync(file, JSON.stringify(rows));
  }
}));
for (const hard of [false, true]) {
  console.log(hard ? "\nCA MỚI (8 kiểu)" : "12 KIỂU CŨ");
  for (const way of ways.split(",")) {
    const r = rows.filter((x) => x.way === way && x.hard === hard), s = (k: string) => r.reduce((n, x) => n + x[k], 0), seen = r.flatMap((x) => x.seen);
    console.log(way.padEnd(10), `giao ${s("delivered")}/${s("total")}, hết ${r.filter((x) => x.delivered === x.total).length}/${r.length} ca, ${s("km").toFixed(0)} km, trễ ${s("late")} (${s("lateMin").toFixed(0)}'), phiền ${s("bothers")}, chặn ${s("blocked")}, cp ${(s("cost") / r.length).toFixed(1)}, đọc đúng ${seen.filter((x) => x.ok).length}/${seen.length}, mượn ${s("borrowed")}/${s("borrowAsked")}, AI ${s("calls")} lỗi ${s("failed")} hỏng ${s("bad")}, ${(s("ms") / Math.max(1, s("calls"))).toFixed(0)} ms/lần`);
  }
}
if (process.env.CHI_TIET) for (const x of rows.filter((x) => x.way === process.env.CHI_TIET && x.delivered < x.total)) console.log(`\n■ ${x.name} s${x.seed} ${x.delivered}/${x.total}\n  ` + x.log.join("\n  "));
if (process.env.SAI) for (const x of rows.filter((x) => x.way === process.env.SAI).flatMap((x) => x.seen).filter((x) => !x.ok)) console.log(JSON.stringify(x));
