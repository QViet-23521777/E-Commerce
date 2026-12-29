import assert from "node:assert/strict";
import { test } from "node:test";
import { ruleBasedAnswer, withNames } from "./checks.js";
import { dispatches, drivers } from "./data.js";

test("tên chỉ gắn vào lần nhắc đầu, không còn ngoặc", () => {
  const { code, name } = drivers.find((d) => d.name)!;
  assert.equal(withNames(`${code} bận. Nhắn **${code}** nhé.`), `${name} ${code} bận. Nhắn ${code} nhé.`);
  assert.equal(withNames(`shipper duy nhất (${code}) bận`), `shipper duy nhất ${name} ${code} bận`);
  assert.equal(withNames('Chưa bật "Nhận việc" (từ sáng).'), "Chưa bật Nhận việc, từ sáng.");
  assert.equal(withNames("Kho (Quận 7) thiếu người"), "Kho, Quận 7, thiếu người");
  assert.equal(withNames("SP-000 lạ"), "SP-000 lạ");
});

test("lời khuyên theo luật là câu nói bình thường, ngắn, không tiêu đề", () => {
  for (const d of dispatches) {
    const text = ruleBasedAnswer(d.id);
    assert.doesNotMatch(text, /NGUYÊN NHÂN|ĐỀ XUẤT|lượt|chặng|\n/);
    assert.ok(text.length < 300, text);
  }
});
