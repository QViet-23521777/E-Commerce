// Kiểm tra đơn giao muộn MỘT lần rồi thoát (để thử):  npm run docker -- late
import { lateOn, latePass } from "./late.js";

if (!lateOn()) {
  console.error("Đang tắt: cần AGENT_LATE_ORDERS=1, TRACKING_AGENT_URL và AGENT_SECRET.");
  process.exit(1);
}
console.log(`Xong: báo ${await latePass()} kiện.`);
