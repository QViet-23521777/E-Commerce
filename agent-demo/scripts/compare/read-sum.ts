import { readFileSync } from "node:fs";
import { sameReading } from "./more-ways.js";
const { xs, out } = JSON.parse(readFileSync(new URL("read-hard.json", import.meta.url), "utf8"));
const byAI = (r: any) => Object.keys(r).indexOf("far") < Object.keys(r).indexOf("after"); // thứ tự khoá khác bản code đọc thay
const key = (r: any) => JSON.stringify([r.max, r.km, r.after, r.areas, r.far, r.never]);
for (const k of ["ai1", "ai2"]) { const i = xs.map((_: any, i: number) => i).filter((i: number) => byAI(out[k][i])); console.log(k, `AI tự đọc ${i.length} câu, đúng ${i.filter((j: number) => sameReading(out[k][j], xs[j])).length}; code trên cùng các câu đó đúng ${i.filter((j: number) => sameReading(out.code[j], xs[j])).length}`); }
const both = xs.map((_: any, i: number) => i).filter((i: number) => byAI(out.ai1[i]) && byAI(out.ai2[i]));
console.log(`AI đọc cả hai lần ${both.length} câu, giống nhau ${both.filter((i: number) => key(out.ai1[i]) === key(out.ai2[i])).length}`);
