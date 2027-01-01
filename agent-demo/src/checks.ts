// CODE KIỂM TRA LẠI AI, và ĐỀ XUẤT THEO LUẬT khi không có AI.
//
// AI có lúc sai (ví dụ đề xuất mời lại người đã từ chối). Code thì luôn đúng luật,
// nên ta dùng code để:
//   1. checkAnswer():     soát từng người chở AI nhắc tới, ghi chú nếu sai luật
//   2. ruleBasedAnswer(): tự đưa ra đề xuất khi mọi mô hình AI đều lỗi
//   3. withNames():       gắn tên thật vào mã, chỉ khi hiện cho kho (AI không thấy tên)

import { dispatches, drivers, offers, type Dispatch, type Driver } from "./data.js";
import { driverState, hubName, kmTo } from "./tools.js";

type Check = { driver: Driver; issues: string[] };

/** Người chở này có nhận được lượt này không? Trả về danh sách lý do KHÔNG được (rỗng = được). */
const checkDriver = (d: Dispatch, driver: Driver): Check => {
  const issues: string[] = [];
  const declined = offers.some(
    (o) => o.dispatchId === d.id && o.driverId === driver.userId && o.status === "declined",
  );
  if (declined) issues.push("đã từ chối lượt này");
  const expired = offers.some(
    (o) => o.dispatchId === d.id && o.driverId === driver.userId && o.status === "expired",
  );
  if (expired) issues.push(`đã để hết giờ lượt này (đang ${driverState(driver)})`);

  if (d.legKind === "last_mile") {
    if (driver.kind === "truck") issues.push("xe hàng không được giao chặng cuối tới khách");
    if (driver.hubCode !== d.hubCode) issues.push(`không thuộc ${hubName(d.hubCode)}`);
  } else if (driver.hubCode !== d.hubCode && driver.headingTo !== d.toHubCode) {
    issues.push(`không thuộc ${hubName(d.hubCode)} và không chạy tới ${hubName(d.toHubCode)}`);
  }

  if (!driver.onDuty) issues.push('đang tắt "Nhận việc"');
  const free = driver.capacity - driver.held;
  if (free < d.size) issues.push(`chỉ còn ${free} chỗ, lượt cần ${d.size}`);
  return { driver, issues };
};

/** Soát mọi mã người chở có trong câu trả lời của AI. */
export const checkAnswer = (dispatchId: string, answer: string): string[] => {
  const d = dispatches.find((x) => x.id === dispatchId);
  if (!d) return [];
  const codes = [...new Set(answer.match(/\b(?:SP|XT)-\d{3}\b/g) ?? [])];
  return codes.map((code) => {
    const driver = drivers.find((x) => x.code === code);
    if (!driver) return `❌ ${code}: không có người chở mã này (AI bịa ra)`;
    const { issues } = checkDriver(d, driver);
    return issues.length === 0
      ? `✅ ${code}: mời được ngay`
      : `⚠️  ${code}: ${issues.join("; ")}`;
  });
};

/** Lời giải thích đi kèm khi nhắc tới người không nhận được ngay, thì không coi là khuyên sai. */
const EXPLAINED = /từ chối|không nhận|bận|hết giờ|lỡ|đủ chỗ|chỗ trống|chỉ còn|đầy|nghỉ|tắt|không giao|không được|không thuộc|không chở/i;

/** Lỗi rõ ràng trong lời nhắn của AI: bịa mã người chở, hoặc khuyên mời người không nhận được mà không nói lý do. */
export const problemsIn = (dispatchId: string, answer: string): string[] => {
  const d = dispatches.find((x) => x.id === dispatchId);
  if (!d) return [];
  const out = (answer.match(/\b(?:SP|XT)-\d{3}\b/g) ?? []).filter((c) => !drivers.some((x) => x.code === c)).map((c) => `Không có người chở ${c}`);
  for (const driver of drivers.filter((x) => answer.includes(x.code))) {
    const { issues } = checkDriver(d, driver);
    const said = answer.split(/(?<=[.!?])\s+/).filter((x) => x.includes(driver.code)).join(" ");
    if (issues.length > 0 && !EXPLAINED.test(said)) out.push(`${driver.code} ${issues.join(", ")}`);
  }
  return [...new Set(out)];
};

/** Đề xuất KHÔNG dùng AI, chỉ dựa vào luật. Dùng khi mọi mô hình đều lỗi. */
export const ruleBasedAnswer = (dispatchId: string): string => {
  const d = dispatches.find((x) => x.id === dispatchId);
  if (!d) return `Không có lượt ${dispatchId}`;
  const byDistance = (a: Check, b: Check) => (kmTo(a.driver, d.hubCode) ?? 999) - (kmTo(b.driver, d.hubCode) ?? 999);
  const checks = drivers.map((x) => checkDriver(d, x));
  const onlyThese = (c: Check, ...allowed: string[]) =>
    c.issues.length > 0 && c.issues.every((i) => allowed.some((a) => i.startsWith(a)));

  const ready = checks.filter((c) => c.issues.length === 0).sort(byDistance);
  const offDuty = checks.filter((c) => onlyThese(c, 'đang tắt "Nhận việc"')).sort(byDistance);
  const partial = checks
    .filter((c) => onlyThese(c, "chỉ còn") && c.driver.capacity - c.driver.held > 0 && c.driver.onDuty)
    .sort(byDistance);

  const where = hubName(d.hubCode).replace(/^Kho /, "");
  const parcels = d.size === 1 ? "Đơn này" : `${d.size} đơn này`;
  const kind = d.legKind === "last_mile" ? "shipper" : d.size > 30 ? "xe tải" : "người chở";
  const need =
    d.legKind === "last_mile"
      ? `${parcels} giao tận nhà khách nên cần một shipper ở ${where}.`
      : d.legKind === "pickup"
        ? `${parcels} cần người tới shop lấy về ${hubName(d.hubCode)}.`
        : `${parcels} cần người chở từ ${hubName(d.hubCode)} tới ${hubName(d.toHubCode)}.`;
  const km = ready[0] ? kmTo(ready[0].driver, d.hubCode) : null;

  if (ready[0]) return `${need} ${ready[0].driver.code} đang rảnh chỗ${km === null ? "" : `, cách kho ${km} km`}, bạn chọn người này nhé.`;
  if (offDuty[0]) return `${need} ${offDuty[0].driver.code} chở được nhưng đang tắt nhận việc, bạn nhắn thử xem. Không được thì cần tìm thêm một ${kind}.`;
  if (partial[0]) {
    const free = partial[0].driver.capacity - partial[0].driver.held;
    return `${need} ${partial[0].driver.code} chỉ còn chỗ cho ${free} kiện, bạn có thể tách ra cho người này chở trước.`;
  }
  const said = offers.some((o) => o.dispatchId === d.id && o.status === "declined");
  return `${need} ${said ? "Người chở được đều đã từ chối." : "Chưa có ai chở được."} Bạn mời lại sau ít phút, hoặc tìm thêm một ${kind} còn trống ${d.size} chỗ.`;
};

/** Bỏ dấu in đậm, ngoặc kép và ngoặc đơn, để đọc như lời nói bình thường. */
const plain = (text: string): string =>
  text
    .replace(/\*\*|["“”]/g, "")
    .replace(/\s*\(((?:SP|XT)-\d{3})\)/g, " $1")
    .replace(/\s*\(([^()]*)\)(?=(\s*(?:[.,;:!?]|$))?)/g, (_all, inside: string, end?: string) => `, ${inside}${end === undefined ? "," : ""}`);

/** Gắn tên thật vào lần nhắc đầu tiên của mỗi mã, chỉ để hiện cho nhân viên kho. */
export const withNames = (text: string): string => {
  const seen = new Set<string>();
  return plain(text).replace(/\b(?:SP|XT)-\d{3}\b/g, (code) => {
    const name = drivers.find((x) => x.code === code)?.name;
    // Dữ liệu thật: database tracking không có tên, nên chỉ hiện mã.
    if (!name || seen.has(code)) return code;
    seen.add(code);
    return `${name} ${code}`;
  });
};

/** In kết quả cuối cùng cho kho: đề xuất có tên thật + phần code soát lại (nếu là đề xuất của AI). */
export const printResult = (dispatchId: string, hubCode: string, answer: string, fromAI: boolean) => {
  console.log(`\n✅ ĐỀ XUẤT CHO KHO ${hubCode}:\n${withNames(answer)}`);
  if (!fromAI) return;
  const notes = checkAnswer(dispatchId, answer);
  if (notes.length > 0) console.log(`\n🔍 Code soát lại các người chở AI nhắc tới:\n${notes.map((n) => "   " + n).join("\n")}`);
};

