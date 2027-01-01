import { randomCases, scenes } from "./cases.js";
import { oldWay, optimiser, simulate, type Result } from "./sim.js";
const row = (n: string, r: Result) => console.log(n.padEnd(14), `${r.km.toFixed(0)} km`.padStart(8), `${r.trips} chuyến`.padStart(11), `trễ ${r.late}`.padStart(8), `${r.lateMin.toFixed(0)} phút trễ`.padStart(14), `chờ ${r.wait.toFixed(0)}'`.padStart(10), `xong ${r.doneMin.toFixed(0)}'`.padStart(11), `kẹt ${r.stuck}`, `${r.slowestMs.toFixed(0)} ms`);
/** `thu` = bộ đơn để chỉnh; không ghi gì = bộ đơn để chấm. */
const dev = process.argv[2] === "thu";
let [w, l] = [0, 0];
const sum = { old: [0, 0, 0, 0, 0], neu: [0, 0, 0, 0, 0] };
for (const c of randomCases(40, dev ? 900_000 : 1000)) {
  const [a, b] = [await simulate(c, oldWay()), await simulate(c, optimiser)];
  for (const [k, r] of [["old", a], ["neu", b]] as const) [r.km, r.trips, r.late, r.lateMin, r.wait / 40].forEach((x, i) => (sum[k][i] += x));
  if (b.km < a.km && b.late <= a.late) w++; else if (b.km > a.km && b.late >= a.late) l++;
}
console.log("40 bài ngẫu nhiên [km, chuyến, trễ, phút trễ, chờ TB]:", sum.old.map(Math.round), "→", sum.neu.map(Math.round), `hơn hẳn ${w}, kém hẳn ${l}`);
for (const s of scenes(dev ? 777 : 4242)) {
  console.log("\n" + s.title);
  row("cách cũ", await simulate(s, oldWay()));
  row("thuật toán", await simulate(s, optimiser));
}
