// Bật / tắt một BẢN THỬ của tracking-service, nối vào database tracking_test.
// Dùng code mới trong be-e.commerce (có đường riêng cho agent), không đụng bản đang chạy thật:
//   - không nối Kafka: không nhận đơn thật, không gửi thông báo ra ngoài (chỉ ghi vào bảng outbox)
//   - database tracking_test, không phải tracking
//
//   npm run test-tracking          bật (container agent-test-tracking)
//   npm run test-tracking -- stop  tắt

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const NAME = "agent-test-tracking";
const sh = (args, opts = {}) => spawnSync("docker", args, { encoding: "utf8", ...opts });

if (process.argv[2] === "stop") {
  sh(["stop", NAME], { stdio: "inherit" });
  process.exit(0);
}

const secret = readFileSync(".env", "utf8").match(/^AGENT_SECRET=(.+)$/m)?.[1]?.trim();
if (!secret) {
  console.error("Chưa có AGENT_SECRET trong .env");
  process.exit(1);
}
// Lấy địa chỉ database của bản thật rồi đổi tên database thành tracking_test. Không in ra (có mật khẩu).
const env = sh(["inspect", "ecommerce-tracking-service", "--format", "{{range .Config.Env}}{{println .}}{{end}}"]).stdout;
const live = env.match(/^DATABASE_URL=(.+)$/m)?.[1];
if (!live) {
  console.error("Không đọc được DATABASE_URL của ecommerce-tracking-service");
  process.exit(1);
}
const url = new URL(live);
url.pathname = "/tracking_test";

const dir = mkdtempSync(join(tmpdir(), "agent-test-"));
const file = join(dir, "env");
writeFileSync(file, `DATABASE_URL=${url}\nPORT=3011\nAGENT_SECRET=${secret}\nNODE_ENV=development\nREQUIRE_CARRIER=true\n`);
const service = resolve("../be-e.commerce/services/trackingServices");
const r = sh(
  ["run", "-d", "--rm", "--init", "--name", NAME, "--network", "be-ecommerce_ecommerce-net", "--env-file", file,
   "-v", `${service}:/app:ro`, "-w", "/app", "node:24-alpine", "node", "-r", "ts-node/register/transpile-only", "src/index.ts"],
  { env: { ...process.env, MSYS_NO_PATHCONV: "1" } },
);
rmSync(dir, { recursive: true, force: true });
if (r.status !== 0) {
  console.error(r.stderr);
  process.exit(1);
}
console.log(`Đã bật ${NAME} (tracking_test). Agent gọi tới nó qua TRACKING_AGENT_URL=http://${NAME}:3011`);
console.log(`Xem log: docker logs -f ${NAME}    Tắt: npm run test-tracking -- stop`);
