// Chạy agent trong một CONTAINER TẠM, gắn vào mạng Docker của hệ thống,
// vì Postgres không mở cổng ra ngoài máy (thiết lập bảo mật của bản chạy thật).
// Container tự xoá khi chạy xong (--rm). Các dịch vụ đang chạy không bị đụng tới.
//
//   npm run docker -- tools            xem công cụ + đề xuất theo luật (không gọi AI)
//   npm run docker -- gemini [mã lượt]  chạy agent Gemini một lần
//   npm run docker -- watch             agent tự chạy định kỳ (Ctrl+C để dừng)
//   AGENT_DETACH=1 npm run docker -- watch   chạy nền luôn; dừng hẳn: docker rm -f agent-demo-watch
//   npm run docker -- claude [mã lượt]  chạy agent Claude

import { spawnSync } from "node:child_process";

const NETWORK = "be-ecommerce_ecommerce-net";
const FILES = { tools: "src/try-tools.ts", gemini: "src/agent-gemini.ts", watch: "src/watch.ts", dispatch: "src/dispatch-once.ts", late: "src/late-once.ts", claude: "src/agent.ts" };

const [what = "tools", ...rest] = process.argv.slice(2);
const file = FILES[what];
if (!file) {
  console.error(`Không biết "${what}". Dùng một trong: ${Object.keys(FILES).join(", ")}`);
  process.exit(1);
}

const args = [
  // AGENT_DETACH=1: chạy nền, tự bật lại khi Docker khởi động lại (xem: docker logs -f agent-demo-watch).
  ...(process.env.AGENT_DETACH
    ? ["run", "-d", "--init", "--restart", "unless-stopped"]
    : ["run", "--rm", "--init"]), // --init: Ctrl+C dừng được chương trình trong container
  // Tên cố định: dừng được bằng  docker stop agent-demo-watch , và không lỡ chạy hai bản cùng lúc.
  "--name", `agent-demo-${what}`,
  "--network", NETWORK,
  "-v", `${process.cwd()}:/app`,
  // node_modules riêng cho Linux (bản trên Windows có file chạy của Windows, không dùng được trong container).
  "-v", "agent-demo-node-modules:/app/node_modules",
  "-w", "/app",
  "--env-file", ".env",
  // Cho phép đổi nhịp chạy ngay khi gõ lệnh: AGENT_INTERVAL_MIN=1 npm run docker -- watch
  ...(process.env.AGENT_INTERVAL_MIN ? ["-e", `AGENT_INTERVAL_MIN=${process.env.AGENT_INTERVAL_MIN}`] : []),
  ...(process.env.AGENT_STUCK_MIN ? ["-e", `AGENT_STUCK_MIN=${process.env.AGENT_STUCK_MIN}`] : []),
  ...["AGENT_AUTO_DISPATCH", "AGENT_NEXT", "AGENT_NEXT_READ", "AGENT_NEXT_AI", "AGENT_LATE_ORDERS", "AGENT_FORECAST", "AGENT_PEAK_HOURS", "AGENT_DISPATCH_SEC", "AGENT_GROUP_KM", "AGENT_BRAIN", "AGENT_PLANNER", "AGENT_PLANNER_AI", "AGENT_PLANNER_AI_PER_HOUR", "TRACKING_AGENT_URL"].flatMap((k) =>
    process.env[k] ? ["-e", `${k}=${process.env[k]}`] : [],
  ),
  "node:24-alpine",
  "sh", "-c",
  // Cài lại thư viện mỗi khi package-lock.json đổi (so với bản đã cài lần trước).
  `cmp -s package-lock.json node_modules/.installed-lock || { npm install --no-fund --no-audit --loglevel=error && cp package-lock.json node_modules/.installed-lock; }; exec npx tsx ${file} ${rest.join(" ")}`,
];

const result = spawnSync("docker", args, { stdio: "inherit" });
process.exit(result.status ?? 1);
