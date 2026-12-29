// Thử cả luồng: đóng vai kho và shipper gọi bản thử tracking-service (gắn x-user-id như cổng API).
// Chạy BÊN TRONG container agent-test-tracking:  docker cp scripts/test-flow.mjs agent-test-tracking:/tmp/ && docker exec agent-test-tracking node /tmp/test-flow.mjs see|spam|play ...
const B = "http://localhost:3011";
const as = (user) => async (method, path, body) => {
  const r = await fetch(B + path, { method, headers: { "content-type": "application/json", "x-user-id": user, "x-user-role": "user" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ...j };
};
const agent = async (path, body) => {
  const r = await fetch(B + path, { method: "POST", headers: { "content-type": "application/json", "x-agent-secret": process.env.AGENT_SECRET }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const show = (label, x) => console.log(`\n### ${label}\n` + JSON.stringify(x, null, 1).slice(0, 900));
const step = process.argv[2];

const khoQ7 = as("agent-test-kho-q7"), khoDN = as("agent-test-kho-dnai");
const sp912 = as("agent-test-sp912"), sp915 = as("agent-test-sp915"), xt908 = as("agent-test-xt908"), sp931 = as("agent-test-sp931");

if (step === "see") {
  show("Kho Q7 thấy lời nhắn của trợ lý", (await khoQ7("GET", "/api/tracking/hub/agent-notes")).data?.map((n) => [n.kind, n.data, n.detail?.slice(0, 80)]));
  show("Kho Đồng Nai thấy", (await khoDN("GET", "/api/tracking/hub/agent-notes")).data?.map((n) => [n.kind, n.data, n.detail?.slice(0, 80)]));
  show("XT-908 (đang tắt) thấy lời mời bật nhận việc", (await xt908("GET", "/api/tracking/shipper/agent-asks")).data);
  show("SP-931 thấy", (await sp931("GET", "/api/tracking/shipper/agent-asks")).data);
  show("SP-912 có đơn mới (cửa sổ + chuông)?", (await sp912("GET", "/api/tracking/shipper/offer")).data);
  show("Người lạ gọi đường của agent (không có khoá)", await fetch(B + "/internal/agent/notes", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.status));
  show("Kho Q7 thử gọi đường của agent bằng tài khoản kho", await fetch(B + "/internal/agent/dispatches/" + process.argv[3] + "/retry", { method: "POST", headers: { "x-user-id": "agent-test-kho-q7" } }).then((r) => r.status));
}
if (step === "spam") {
  const [q7, dn] = [process.argv[3], process.argv[4]];
  show("Agent thử gửi lại lần nữa ngay (máy chủ phải chặn)", await agent(`/internal/agent/dispatches/${q7}/retry`, {}));
  const hubId = process.argv[5];
  show("Agent thử nhắn SP-931 lần nữa (máy chủ phải bỏ qua)", await agent("/internal/agent/notes", { hubId, dispatchId: dn, driverId: "agent-test-sp931", kind: "asked_on_duty", data: { count: 3 } }));
  show("Agent thử gửi dữ liệu lạ (phải bị từ chối)", await agent("/internal/agent/notes", { hubId, kind: "advice", data: { phone: "0909" } }));
  show("Agent thử gửi lời riêng cho shipper (phải bị từ chối)", await agent("/internal/agent/notes", { hubId, driverId: "agent-test-sp931", kind: "asked_on_duty", detail: "xin chào" }));
}
if (step === "play") {
  let o = (await sp912("GET", "/api/tracking/shipper/offer")).data;
  if (o) show("SP-912 bấm Từ chối", (await sp912("POST", `/api/tracking/shipper/offers/${o.id}/decline`)).status);
  await wait(3000);
  o = (await sp915("GET", "/api/tracking/shipper/offer")).data;
  show("SP-915 có đơn?", o && { id: o.id, count: o.count ?? o.orderIds?.length });
  if (o) show("SP-915 bấm Từ chối", (await sp915("POST", `/api/tracking/shipper/offers/${o.id}/decline`)).status);
  await wait(3000);
  show("XT-908 bấm nút Bật nhận việc (trên lời mời)", (await xt908("PUT", "/api/tracking/shipper/duty", { on: true })).data?.onDuty);
  show("SP-931 bấm nút Bật nhận việc", (await sp931("PUT", "/api/tracking/shipper/duty", { on: true })).data?.onDuty);
  await wait(6000);
  for (const [name, who] of [["XT-908", xt908], ["SP-931", sp931]]) {
    const offer = (await who("GET", "/api/tracking/shipper/offer")).data;
    show(`${name} nhận được đơn mới?`, offer ? { id: offer.id, from: offer.from, to: offer.to } : null);
    if (offer) show(`${name} bấm Nhận`, (await who("POST", `/api/tracking/shipper/offers/${offer.id}/accept`)).data?.status);
  }
  show("XT-908 còn thấy lời mời bật nhận việc?", (await xt908("GET", "/api/tracking/shipper/agent-asks")).data);
}
