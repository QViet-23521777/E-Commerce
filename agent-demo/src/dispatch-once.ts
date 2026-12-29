// Chạy MỘT lượt tự giao rồi thoát (để thử):  npm run docker -- dispatch
import { autoDispatchOn, dispatchPass } from "./auto-dispatch.js";

if (!autoDispatchOn()) {
  console.error("Tự giao đang tắt: cần AGENT_AUTO_DISPATCH=1, TRACKING_AGENT_URL và AGENT_SECRET.");
  process.exit(1);
}
const r = await dispatchPass();
console.log(`Xong: giao ${r.sent} lượt, gom ${r.grouped} nhóm.`);
