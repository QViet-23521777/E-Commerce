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

  const ideas: string[] = [];
  if (ready[0]) ideas.push(`Chọn đích danh ${ready[0].driver.code}: đủ điều kiện, gần nhất (${kmTo(ready[0].driver, d.hubCode) ?? "?"} km).`);
  if (offDuty[0]) ideas.push(`Liên hệ ${offDuty[0].driver.code} bật "Nhận việc": đủ chỗ và đúng tuyến, chỉ đang tắt.`);
  if (partial[0]) {
    const free = partial[0].driver.capacity - partial[0].driver.held;
    ideas.push(`Huỷ lượt, tách thành ${free} + ${d.size - free} kiện để ${partial[0].driver.code} chở trước ${free} kiện.`);
  }
  if (ideas.length === 0) ideas.push("Gửi lại từ đầu sau ít phút, khi có người rảnh hoặc bật lại \"Nhận việc\".");

  // Kho cần thêm gì, nếu các cách trên không được (không nhắc tới admin).
  const needKind = d.legKind === "last_mile" ? "shipper" : d.size > 30 ? "xe hàng" : "shipper hoặc xe hàng";
  const need =
    `${hubName(d.hubCode)} cần thêm ít nhất 1 ${needKind} còn trống từ ${d.size} chỗ trở lên` +
    (d.legKind === "last_mile" ? " để giao tới khách" : ` cho tuyến tới ${hubName(d.toHubCode)}`) +
    `. Trong lúc chờ: gọi người chở đang tắt "Nhận việc" của kho, hoặc tách lượt thành phần nhỏ hơn.`;

  const why =
    ready.length > 0
      ? "Có người đủ điều kiện nhưng chưa được hỏi tới."
      : "Không còn ai vừa đang bật \"Nhận việc\", vừa đủ chỗ, vừa đúng tuyến mà chưa từ chối.";
  return (
    `(Đề xuất theo luật, không dùng AI)\nNGUYÊN NHÂN: ${why}\nĐỀ XUẤT:\n` +
    `${ideas.map((t, i) => `${i + 1}. ${t}`).join("\n")}\nNẾU KHÔNG ĐƯỢC: ${need}`
  );
};

/** Gắn tên thật sau mã, chỉ để hiện cho nhân viên kho. */
export const withNames = (text: string): string =>
  text.replace(/\b(?:SP|XT)-\d{3}\b/g, (code) => {
    const driver = drivers.find((x) => x.code === code);
    // Dữ liệu thật: database tracking không có tên, nên chỉ hiện mã.
    return driver?.name ? `${code} (${driver.name})` : code;
  });

/** In kết quả cuối cùng cho kho: đề xuất có tên thật + phần code soát lại (nếu là đề xuất của AI). */
export const printResult = (dispatchId: string, hubCode: string, answer: string, fromAI: boolean) => {
  console.log(`\n✅ ĐỀ XUẤT CHO KHO ${hubCode}:\n${withNames(answer)}`);
  if (!fromAI) return;
  const notes = checkAnswer(dispatchId, answer);
  if (notes.length > 0) console.log(`\n🔍 Code soát lại các người chở AI nhắc tới:\n${notes.map((n) => "   " + n).join("\n")}`);
};

