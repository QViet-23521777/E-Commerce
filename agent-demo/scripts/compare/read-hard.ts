// Bài ĐỌC riêng: 40 câu lắt léo, code đọc đã chốt từ trước. npx tsx --env-file-if-exists=.env scripts/compare/read-hard.ts [số lần AI]
import { writeFileSync } from "node:fs";
import { newUse } from "./loop-ways.js";
import type { Answer } from "./more-world.js";
import { readByAI, readByCode, sameReading, type Reading } from "./more-ways.js";
type T = Answer["truth"];
const L: [string, T][] = [
  ["12 đơn thì chịu, chừng 5 thôi", { max: 5 }], ["trên 4 đơn là mình k nhận nha", { max: 4 }], ["3 đơn thì ít quá mà 12 thì nhiều quá, 7 đi", { max: 7 }], ["hôm qua chở 10 đơn gãy cả baga, nay cho 6 thôi", { max: 6 }],
  ["đưa mình sáu bảy đơn gì đó thì ok, đừng quá 7", { max: 7 }], ["cốp xe còn chỗ cho đúng 2 thùng nữa", { max: 2 }], ["mình lấy 4 được hông", { max: 4 }], ["cho 1 chục thì đi, chứ 12 nặng lắm", { max: 10 }],
  ["bớt 4 đơn đi thì mình chạy", { max: 8 }], ["nửa chỗ đó thôi nha", { max: 6 }], ["một phần ba là vừa", { max: 4 }], ["k nhận quá năm", { max: 5 }],
  ["xa vl", { far: true }], ["có 2 đơn mà bắt chạy qua tận bên kia sông thì ai mà đi", { far: true }], ["tiền xăng không bõ, có mấy đơn quanh quanh thì nhắn", { far: true }], ["đường ko xa nhưng 12 đơn thì oải, 5 đơn thôi", { max: 5 }],
  ["pin xe điện còn đi được 15 cây à", { km: 15 }], ["quá 10km là mình không đi", { km: 10 }], ["đi 10 cây thì được chứ 20 cây thì thôi", { km: 10 }], ["12km á, 8 thôi", { km: 8 }],
  ["1 tiếng nữa mình mới rảnh", { inMin: 60 }], ["đợi tí, 15' nữa nha", { inMin: 15 }], ["một tiếng rưỡi nữa xong việc nhà thì chạy", { inMin: 90 }], ["vừa vá xe mất 30 phút, giờ thì đi được rồi nhưng 6 đơn thôi", { max: 6 }],
  ["chờ mình đổ xăng xíu, chừng mười lăm phút", { inMin: 15 }], ["40 phút nữa mình xong, lúc đó lấy được 5 đơn", { inMin: 40, max: 5 }], ["đừng đưa đơn hướng Tây, hướng Bắc thì mình lấy", { areas: ["Bắc"] }], ["mình ở phía Nam nhưng giờ chỉ muốn đi Bắc", { areas: ["Bắc"] }],
  ["bên Đông kẹt xe lắm, cho mình bên Nam đi", { areas: ["Nam"] }], ["Bắc thì ok", { areas: ["Bắc"] }], ["hướng Tây 4 đơn thì mình lấy, còn hướng Bắc cho người khác", { areas: ["Tây"], max: 4 }], ["mấy đơn sát bên kho thì lấy chứ còn lại thôi", { areas: ["Gần kho"] }],
  ["nghỉ luôn rồi bạn ơi, 5 đơn hay 1 đơn cũng vậy", { never: true }], ["giờ có trả gấp đôi cũng không đi, mệt xỉu", { never: true }], ["mai nhé", { never: true }], ["đang ở xa, về quê rồi", { never: true }],
  ["chở hết 12 đơn xong là 30 phút nữa mình xỉu luôn đó, 3 đơn thôi", { max: 3 }], ["xe hư mà thợ hẹn 45 phút", { inMin: 45 }], ["ba mình nhập viện rồi, xin lỗi nha", { never: true }], ["nay nhận 20 đơn rồi, thêm 2 đơn nữa rồi nghỉ", { max: 2 }],
];
const xs: Answer[] = L.map(([text, truth]) => ({ code: "x", text, truth, t: 0, n: 12, km: 14, areas: /Đông|Nam/.test(text) ? ["Đông", "Nam", "Bắc"] : /kho/.test(text) ? ["Bắc", "Gần kho"] : ["Bắc", "Tây"] }));
const out: any = { code: await readByCode(xs, newUse()) };
/** Hiểu sai mà vẫn làm theo mới nguy hiểm: mời quá sức, hoặc bỏ hẳn người còn đi được. */
const show = (name: string, rs: (Reading | null)[]) => { const ok = rs.map((r, i) => !!r && sameReading(r, xs[i])); console.log(name, `${ok.filter(Boolean).length}/${xs.length}`); if (process.env.SAI) ok.forEach((o, i) => o || console.log("   ", xs[i].text, JSON.stringify(xs[i].truth), "->", JSON.stringify(rs[i]))); };
show("code", out.code);
for (let k = 1; k <= Number(process.argv[2] ?? 1); k++) {
  const use = newUse();
  const rs = (await Promise.all(Array.from({ length: xs.length / 4 }, (_, i) => readByAI(xs.slice(i * 4, i * 4 + 4), use)))).flat();
  out[`ai${k}`] = rs; show(`ai lần ${k} (gọi ${use.calls}, lỗi ${use.failed}, hỏng ${use.bad}, ${Math.round(use.ms / use.calls)} ms/lần)`, rs);
}
if (out.ai2) console.log("hai lần AI giống nhau", out.ai1.filter((r: any, i: number) => JSON.stringify(r) === JSON.stringify(out.ai2[i])).length);
writeFileSync(new URL("read-hard.json", import.meta.url), JSON.stringify({ xs, out }));
