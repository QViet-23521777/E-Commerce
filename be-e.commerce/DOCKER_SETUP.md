# 🐳 Docker Setup - Run All Services

## Yêu cầu

- Docker Desktop cài đặt
- Docker Compose v2+

Chỉ có một file compose: `docker-compose.yml` ở gốc `be-e.commerce`. Mọi lệnh dưới đây chạy ở thư mục đó.

## 🚀 Chạy toàn bộ ứng dụng

```bash
# Build và khởi động tất cả services (chạy nền)
docker compose up -d --build

# Chỉ khởi động lại, không build
docker compose up -d

# Dừng (giữ dữ liệu)
docker compose down
```

Lần đầu chạy trên máy mới, Postgres tạo 16 database bằng `docker/postgres/init/01-create-databases.sql`
(mỗi service một DB và một DB `_test`). Mỗi service tự chạy migration của nó lúc khởi động
(`src/db/migrations`, qua `src/db/migrate.ts`), nên không có bước tạo bảng thủ công. Dữ liệu mẫu:
xem mục seed trong `docs/codebase-map/OVERVIEW.md`.

### Kiểm tra logs

```bash
docker compose logs -f                    # tất cả
docker compose logs -f gateway            # một service (tên như trong docker-compose.yml)
docker compose logs -f inventory-service
```

## 📋 Các service trong stack

| Service (compose)   | Port  | Database (Postgres)   | Mô tả                          |
| ------------------- | ----- | --------------------- | ------------------------------ |
| `gateway`           | 3000  | -                     | API Gateway                    |
| `user-service`      | 3001  | `ecommerce_users`     | Tài khoản, quyền, shop         |
| `mail-service`      | 3002  | -                     | Gửi email                      |
| `inventory-service` | 3003  | `ecommerce_inventory` | Sản phẩm, review, tồn kho      |
| `activity-service`  | 3004  | `activity`            | Hành vi người dùng             |
| `payment-service`   | 3005  | `payment`             | Đơn hàng, MoMo/VNPay, ví, điểm |
| `promotion-service` | 3006  | `promotion`           | Mã giảm giá                    |
| `chat-service`      | 3007  | `chat`                | Chat buyer ↔ shop              |
| `cart-service`      | 3008  | `cart`                | Giỏ hàng, snapshot đơn         |
| `support-service`   | 3009  | `support`             | Danh mục, feedback, ngân hàng  |
| `postgres`          | 5433  | (16 DB)               | PostgreSQL 18                  |
| `redis`             | 6379  | -                     | Cache / hàng đợi activity      |
| `kafka`             | 9092  | -                     | Message queue                  |

Postgres: user/password `ecommerce` / `ecommerce`; trong mạng Docker là `postgres:5432`, từ máy là
`localhost:5433`.

## ✅ Kiểm tra các services

Mỗi service có `/health`; trả `"status":"ok"` khi DB (và Redis/Kafka nếu service dùng) trả lời,
`"error"` khi không.

```bash
curl http://localhost:3000/health   # gateway
curl http://localhost:3005/health   # payment-service, tương tự cho 3001–3009
```

Trên Windows PowerShell dùng `curl.exe` thay cho `curl`.

## 🐘 Vào Postgres

```bash
docker compose exec postgres psql -U ecommerce -d payment        # một DB cụ thể
docker compose exec postgres psql -U ecommerce -d postgres -c '\l'   # liệt kê DB
```

Từ máy (DBeaver, psql cài sẵn…): host `localhost`, port `5433`, user/pass `ecommerce`.

## 🧹 Dọn dẹp

```bash
docker compose down              # dừng, giữ dữ liệu
docker compose down --rmi all    # dừng và xoá images
docker compose down -v           # ⚠️ xoá cả volume pg-data = mất toàn bộ dữ liệu Postgres
```

Sau `down -v`, lần `up` kế tiếp dựng lại DB trống từ init SQL; seed lại theo `OVERVIEW.md`.

## 🏭 Chạy production

Mỗi Dockerfile có 2 stage dùng được: `dev` (nodemon + ts-node, `docker-compose.yml` dùng stage này)
và `runtime` (JS đã build, chỉ dependency production, chạy bằng user `node` — stage mặc định).
`docker-compose.prod.yml` ghi đè file gốc: build stage `runtime`, bỏ mount `./src` và lệnh dev,
chỉ mở gateway ở `127.0.0.1:3000` (đặt reverse proxy như Caddy/Nginx phía trước), thêm healthcheck
cho mọi service và giới hạn log.

```bash
cp .env.example .env                          # điền POSTGRES_PASSWORD
# mỗi service: cp .env.docker.example .env.docker, đổi secret và mật khẩu trong DATABASE_URL
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build --wait
```

`POSTGRES_PASSWORD` chỉ có tác dụng khi volume `pg-data` còn trống; đổi mật khẩu trên DB đã có
phải làm bằng `ALTER USER ecommerce PASSWORD '...'`.

## 🌐 Mở ra internet bằng Cloudflare Tunnel (không cần VPS/domain)

`docker-compose.tunnel.yml` thêm container `cloudflared` (quick tunnel, miễn phí, không cần tài
khoản) trỏ vào gateway, và cấu hình gateway cho chế độ công khai:

- `TRUSTED_PROXY_IPS` = IP cố định của `cloudflared` → gateway lấy IP thật của khách từ header
  `CF-Connecting-IP` (chỉ tin header này từ `cloudflared`), nên rate limit tính riêng từng người.
- `ADMIN_IP_WHITELIST_ENABLED=false` → admin đăng nhập được từ bất kỳ đâu; bảo vệ bằng mật khẩu +
  OTP email bắt buộc (hết hạn sau 5 phút, sai 5 lần phải đăng nhập lại).

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.tunnel.yml up -d --build --wait
docker compose logs cloudflared | grep trycloudflare.com    # URL công khai
```

⚠️ Không chạy `cloudflared` trực tiếp trên máy (ngoài Docker): khi đó mọi khách đến từ địa chỉ
bridge `172.18.0.1` đang nằm trong `ADMIN_ALLOWED_IPS`, và rate limit gộp tất cả khách làm một.
URL quick tunnel đổi mỗi lần container `cloudflared` khởi động lại. Tắt máy hoặc Docker là web ngừng.

### Một lệnh: `scripts/start-public.ps1`

Bật stack + tunnel, lấy URL tunnel, chờ gateway trả lời qua internet, và nếu URL đổi thì đặt
`NEXT_PUBLIC_API_URL` trên Vercel (production) rồi redeploy FE. Đọc `POSTGRES_PASSWORD` và
`VERCEL_PRODUCTION_HOST` từ `.env`.

```powershell
# Một lần: đăng nhập và nối thư mục FE với project Vercel
cd ..\fe-e.commerce; npx vercel login; npx vercel link; cd ..\be-e.commerce

.\scripts\start-public.ps1           # bật web (thêm -Build sau khi đổi code BE)
.\scripts\start-public.ps1 -Stop     # tắt web, quay lại stack dev
```

## 🐛 Troubleshooting

### Port đang bị chiếm

```bash
netstat -ano | findstr :3000     # Windows
lsof -i :3000                    # macOS/Linux
```

### Service không kết nối được Postgres/Redis/Kafka

```bash
docker compose ps
docker compose logs postgres
docker compose logs redis
docker compose logs kafka
```

Service chờ `postgres` healthy rồi mới khởi động (`depends_on: condition: service_healthy`). Nếu
`/health` báo `"error"`, xem log của service đó: lỗi DB được trả về dạng `"Database unavailable"`.

### Build lại toàn bộ

```bash
docker compose build --no-cache
docker compose up -d
```

## 📝 Environment Variables

Mỗi service đọc `.env.docker` của nó (không được commit; mẫu ở `.env.docker.example` nếu có):

- `gateway/.env.docker`
- `services/<tên>Services/.env.docker` cho user, mail, inventory, activity, payment, promotion,
  chat, cart, support

Biến DB: `DATABASE_URL=postgres://ecommerce:ecommerce@postgres:5432/<db>`. Sửa các file này trước
khi chạy `docker compose up`.

## 💾 Persistent Data

- `pg-data` — dữ liệu Postgres, mount tại `/var/lib/postgresql` (ảnh PG18 lưu ở
  `/var/lib/postgresql/<major>/`, nên mount thư mục cha).
- Redis, Kafka/Zookeeper không có volume riêng: dữ liệu mất khi container bị xoá.
