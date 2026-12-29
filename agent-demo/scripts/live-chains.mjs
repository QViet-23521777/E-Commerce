// 10 chuỗi đơn thật trên hệ thống thật, để xem agent làm gì.
// Gọi qua cổng API công khai, như người dùng bấm trên web. Mật khẩu đọc từ file, không in ra.
// Chỉ dùng tài khoản agent-test-*, shop01 và xe mẫu XT-006 của Kho Quận 7.
//   node scripts/live-chains.mjs
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const U = "https://ecommerce.amarok-bramble.ts.net";
const envOf = (file) => Object.fromEntries(
  fs.readFileSync(file, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]));
const mine = envOf("D:/DA2/E-Commerce/agent-demo/.env");
const users = envOf("D:/DA2/E-Commerce/be-e.commerce/services/userServices/.env");
const SPOON = "01a21885-1a37-7451-8095-3bc61a496988"; // inventory id, 119.869 đ
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const stamp = () => `[${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s]`;
const log = (...a) => console.log(stamp(), ...a);
const sql = (q) => execFileSync("docker", ["exec", "ecommerce-postgres", "psql", "-U", "ecommerce", "-d", "tracking", "-tAc", q], { encoding: "utf8" }).trim();

async function call(token, method, path, body) {
  const r = await fetch(U + path, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json };
}
async function login(path, email, password) {
  const r = await call(null, "POST", path, { email, password });
  const tok = r.json?.tokens?.accessToken ?? r.json?.data?.tokens?.accessToken ?? r.json?.data?.accessToken;
  if (!tok) throw new Error(`đăng nhập ${email} lỗi ${r.status}: ${JSON.stringify(r.json).slice(0, 200)}`);
  return tok;
}

const buyer = await login("/api/users/login", "agent-test-buyer@test.local", mine.TEST_PASSWORD);
const shop = await login("/api/users/login", "shop01@seed.shop", users.SEED_SHOP_PASSWORD);
const kho = await login("/api/hub/login", "agent-test-kho-q7@test.local", mine.TEST_PASSWORD);
const sp990 = await login("/api/shipper/login", "agent-test-sp-q7@test.local", mine.TEST_PASSWORD);
const xt006 = await login("/api/shipper/login", "xe.hcm-q7@seed.hub", users.SEED_STAFF_PASSWORD);
log("Đăng nhập đủ 5 vai: người mua, shop01, kho Q7, SP-990, XT-006");

const results = [];
const note = (n, name, outcome, agent) => { results.push({ n, name, outcome, agent }); log(`== Chuỗi ${n} xong: ${outcome}`); };

async function order(n) {
  const r = await call(buyer, "POST", "/api/payments/wallet/checkout", {
    amount: 119869,
    orderInfo: `agent-test chuỗi ${n}`,
    items: [{ productId: SPOON, quantity: 1 }],
    shippingAddress: { fullName: `agent-test ${n}`, phone: "0900000000", line1: "702 Nguyễn Văn Linh, Tân Hưng, Quận 7", city: "Ho Chi Minh", zip: "700000", lat: 10.7296, lng: 106.7218 },
    shippingMethod: "standard",
  });
  const id = r.json?.data?.orderId;
  if (r.status >= 300 || !id) throw new Error(`đặt đơn ${n} lỗi ${r.status}: ${JSON.stringify(r.json).slice(0, 300)}`);
  log(`Chuỗi ${n}: người mua đặt đơn ${id.slice(0, 8)} (trả bằng ví)`);
  return id;
}
async function confirm(id) {
  const r = await call(shop, "PATCH", `/api/payments/${id}/fulfillment`, { action: "confirm" });
  if (r.status >= 300) throw new Error(`shop xác nhận lỗi ${r.status}: ${JSON.stringify(r.json).slice(0, 200)}`);
}
async function dispatch(id, driverId) {
  for (let i = 0; i < 40; i++) { // vận đơn đi qua Kafka nên có thể chậm vài giây
    const r = await call(kho, "POST", "/api/hub/dispatches", { orderIds: [id], ...(driverId ? { driverId } : {}) });
    if (r.status === 201) return r.json.data;
    if (r.status !== 404 && r.status !== 400) throw new Error(`giao đơn lỗi ${r.status}: ${JSON.stringify(r.json).slice(0, 200)}`);
    await sleep(1500);
  }
  throw new Error("vận đơn không tới kho");
}
const status = (d) => sql(`select status from dispatches where id='${d}'`);
async function offerFor(token, d, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await call(token, "GET", "/api/shipper/offer");
    const o = r.json?.data;
    if (o && sql(`select dispatch_id from dispatch_offers where id='${o.id}'`) === d) return o;
    await sleep(700);
  }
  return null;
}
async function waitFor(what, test, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await test(); if (v) return v; await sleep(3000); }
  throw new Error(`hết giờ chờ: ${what}`);
}
const notesOf = (d) => sql(`select string_agg(kind || coalesce(' ' || (data->>'driverCode'), ''), ', ' order by created_at) from agent_notes where dispatch_id='${d}'`);
const answers = (d) => sql(`select string_agg(s.code || ' ' || o.status, ', ' order by o.created_at) from dispatch_offers o join shippers s on s.user_id=o.driver_id where o.dispatch_id='${d}'`);
const driverId = (code) => sql(`select user_id from shippers where code='${code}'`);
const duty = async (token, on) => { const r = await call(token, "PUT", "/api/shipper/duty", { on }); if (r.status >= 300) throw new Error(`duty ${r.status}`); };

// ---------- Phần A: XT-006 còn là xe mẫu, tự nhận sau 10 giây ----------
// FROM=B: bỏ qua phần A và chuỗi 9, 8 (đã chạy), XT-006 đã thôi tự nhận.
const FROM_B = ["B", "C", "D"].includes(process.env.FROM);
// FROM=C: chuỗi 5 và 10 cũng đã chạy, chỉ còn 6 và 7.
const FROM_C = process.env.FROM === "C" || process.env.FROM === "D";
// FROM=D: chỉ chạy lại chuỗi 7.
const FROM_D = process.env.FROM === "D";
if (!FROM_B) {
for (const n of [1, 2, 3]) {
  const id = await order(n); await confirm(id);
  const d = await dispatch(id);
  log(`Chuỗi ${n}: kho giao đơn, hệ thống mời người chở`);
  await waitFor("XT-006 tự nhận", async () => status(d.id) === "accepted", 60000);
  note(n, "Xe mẫu tự nhận", `thành công (${answers(d.id)})`, notesOf(d.id) || "không làm gì");
}
{
  const id = await order(4); await confirm(id);
  const d = await dispatch(id, driverId("XT-006"));
  log("Chuỗi 4: kho giao thẳng cho XT-006");
  await waitFor("XT-006 nhận", async () => status(d.id) === "accepted", 60000);
  note(4, "Kho giao thẳng cho một người", `thành công (${answers(d.id)})`, notesOf(d.id) || "không làm gì");
}

// Chuỗi 9: người mua huỷ trước khi shop xác nhận
{
  const id = await order(9);
  const r = await call(buyer, "POST", `/api/payments/${id}/cancel`, { reason: "agent-test đổi ý" });
  const wallet = (await call(buyer, "GET", "/api/wallets")).json?.data?.balance;
  note(9, "Người mua huỷ đơn", `đơn bị huỷ (${r.status}), ví còn ${wallet ?? "?"} đ`, "không liên quan, không có lượt giao");
}

// ---------- Phần B: XT-006 dùng công tắc Nhận việc nên thôi tự nhận ----------
await duty(xt006, false); await duty(xt006, true);
} // hết phần chạy khi không có FROM=B
log("XT-006 tắt rồi bật Nhận việc: từ giờ không tự nhận nữa");

// Chuỗi 8: XT-006 từ chối, kho tự huỷ lượt giao
if (!FROM_B) {
  const id = await order(8); await confirm(id);
  const d = await dispatch(id);
  const o = await offerFor(xt006, d.id); await call(xt006, "POST", `/api/shipper/offers/${o.id}/decline`);
  await call(kho, "POST", `/api/hub/dispatches/${d.id}/cancel`);
  log("Chuỗi 8: XT-006 từ chối, kho huỷ lượt giao. Chờ 90 giây xem agent có đụng vào không");
  await sleep(90000);
  note(8, "Kho tự huỷ lượt giao", `đã huỷ (${status(d.id)})`, notesOf(d.id) || "không làm gì (đúng)");
}

// Chuỗi 5: XT-006 từ chối, SP-990 đang tắt Nhận việc -> agent phải nhắn SP-990
if (!FROM_C) {
  const id = await order(5); await confirm(id);
  const d = await dispatch(id);
  const o = await offerFor(xt006, d.id); await call(xt006, "POST", `/api/shipper/offers/${o.id}/decline`);
  log("Chuỗi 5: XT-006 từ chối. Không còn ai đang làm, lượt giao bị kẹt. Chờ agent...");
  const ask = await waitFor("agent nhắn SP-990", async () => {
    const r = await call(sp990, "GET", "/api/shipper/agent-asks");
    return r.json?.data?.length ? r.json.data[0] : null;
  }, 8 * 60000);
  log(`Chuỗi 5: SP-990 thấy trên trang: "${ask.hubName} đang cần bạn chở ${ask.count} kiện" -> bấm Bật nhận việc`);
  await duty(sp990, true);
  const o2 = await offerFor(sp990, d.id, 60000);
  await call(sp990, "POST", `/api/shipper/offers/${o2.id}/accept`);
  await duty(sp990, false);
  note(5, "Không ai đang làm", `thành công nhờ agent (${answers(d.id)}, ${status(d.id)})`, notesOf(d.id));
}

// Chuỗi 10: mọi người đều từ chối -> agent báo kho cần thêm người
if (!FROM_C) {
  await duty(sp990, true);
  const id = await order(10); await confirm(id);
  const d = await dispatch(id);
  for (const [tok, code] of [[xt006, "XT-006"], [sp990, "SP-990"]]) {
    const o = await offerFor(tok, d.id, 60000);
    if (o) { await call(tok, "POST", `/api/shipper/offers/${o.id}/decline`); log(`Chuỗi 10: ${code} từ chối`); }
  }
  await duty(sp990, false);
  await waitFor("agent báo kho thiếu người", async () => notesOf(d.id).includes("needs_more"), 4 * 60000);
  await call(kho, "POST", `/api/hub/dispatches/${d.id}/cancel`);
  note(10, "Mọi người từ chối", `kẹt, kho huỷ sau khi đọc báo (${answers(d.id)})`, notesOf(d.id));
}

// Chuỗi 6: XT-006 không trả lời -> lỡ lời mời -> agent gửi lại -> XT-006 nhận
if (!FROM_D) {
  const id = await order(6); await confirm(id);
  const d = await dispatch(id);
  log("Chuỗi 6: XT-006 không trả lời. Lời mời hết hạn sau 5 phút...");
  await waitFor("agent gửi lại", async () => notesOf(d.id).includes("retried"), 9 * 60000);
  const o = await offerFor(xt006, d.id, 60000);
  await call(xt006, "POST", `/api/shipper/offers/${o.id}/accept`);
  log("Chuỗi 6: agent gửi lại, XT-006 nhận lời mời mới");
  note(6, "Lỡ lời mời", `thành công nhờ agent (${answers(d.id)}, ${status(d.id)})`, notesOf(d.id));
}

// Chuỗi 7: XT-006 lỡ mãi -> agent gửi lại tối đa 2 lần rồi thôi
{
  const id = await order(7); await confirm(id);
  const d = await dispatch(id);
  log("Chuỗi 7: XT-006 không bao giờ trả lời. Xem agent có dừng sau 2 lần gửi lại...");
  await waitFor("agent gửi lại lần 2", async () => (notesOf(d.id).match(/retried/g) ?? []).length >= 2, 25 * 60000);
  await waitFor("lời mời cuối hết hạn", async () => status(d.id) === "waiting", 8 * 60000);
  log("Chuỗi 7: đã gửi lại 2 lần, chờ thêm 3 phút xem agent có gửi lần 3 không");
  await sleep(180000);
  const times = (notesOf(d.id).match(/retried/g) ?? []).length;
  await call(kho, "POST", `/api/hub/dispatches/${d.id}/cancel`);
  note(7, "Lỡ lời mời mãi", `kẹt, agent gửi lại ${times} lần rồi dừng (${answers(d.id)})`, notesOf(d.id));
}

results.sort((a, b) => a.n - b.n);
fs.writeFileSync("D:/DA2/E-Commerce/agent-demo/scripts/live-chains-result.json", JSON.stringify(results, null, 2));
console.log("\n===== KẾT QUẢ =====");
for (const r of results) console.log(`${r.n}. ${r.name}: ${r.outcome}\n   agent: ${r.agent}`);
