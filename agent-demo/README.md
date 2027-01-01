# Bản thử agent: gợi ý xử lý lượt giao bị kẹt

Bản học, **dữ liệu giả, chỉ đọc**. Không đụng database thật, không sửa gì trong hệ thống.

## Chạy
```
npm install
npm run tools            # xem công cụ trả về gì, KHÔNG gọi Claude, không cần khoá
copy .env.example .env   # rồi điền ANTHROPIC_API_KEY
npm start                # chạy agent thật, có gọi Claude (tốn vài cent)

# Bản Gemini (có gói miễn phí): điền GEMINI_API_KEY trong .env
npm run gemini:models    # xem tên mô hình dùng được, nếu báo lỗi 404
npm run gemini           # chạy agent bằng Gemini
```

Hai bản dùng chung `prompt.ts` (lời dặn) và `tools.ts` (công cụ). Chỉ phần bộ não khác: so sánh `agent.ts` với `agent-gemini.ts`.

## Chạy trên database (tài khoản chỉ đọc)
Postgres không mở cổng ra ngoài máy, nên agent chạy trong container tạm gắn vào mạng Docker:
```
npm run docker -- tools      # xem dữ liệu đọc từ database + đề xuất theo luật (không gọi AI)
npm run docker -- gemini     # chạy agent Gemini trên database, một lần
npm run docker -- watch      # agent TỰ CHẠY mỗi 5 phút, in đề xuất ra màn hình (Ctrl+C để dừng)
```
- Đổi nhịp chạy: `AGENT_INTERVAL_MIN` trong `.env`, hoặc gõ `AGENT_INTERVAL_MIN=1 npm run docker -- watch` (Git Bash).
- Chế độ tự chạy chỉ hỏi lại AI về một lượt khi tình hình lượt đó thay đổi, để tiết kiệm lượt gọi miễn phí.
- **GPS:** đọc vị trí mới nhất trong Redis (`gps:driver:<id>`, chỉ lệnh đọc), tính km tới kho giao. AI chỉ thấy số km.
  Vị trí thử cho người chở thử: `sh db/seed-gps-test.sh` (tự hết hạn sau 2 giờ).
- **Tên người chở:** chỉ hiện cho kho, không gửi cho AI. Cần chạy `db/grant-driver-names.sql` trong database
  `ecommerce_users` (tạo view chỉ có id + tên của tài khoản shipper). Chưa chạy thì chỉ hiện mã.
- `DATABASE_URL` trong `.env` đang trỏ vào `tracking_test` (bản để thử). Đổi đuôi thành `/tracking` để đọc database thật.
- Tài khoản `agent_readonly` chỉ được SELECT 6 bảng giao đơn, và chỉ 2 cột `id`, `status` của `shipments`. Không sửa được gì, không đọc được tên hay địa chỉ khách.
- Thư mục `db/`: tạo và gỡ tài khoản, dựng và dọn tình huống kẹt trong `tracking_test`:
  ```
  docker cp db/. ecommerce-postgres:/tmp/agentdb
  docker exec ecommerce-postgres psql -U ecommerce -d tracking_test -f /tmp/agentdb/seed-stuck-test.sql     # dựng lại
  docker exec ecommerce-postgres psql -U ecommerce -d tracking_test -f /tmp/agentdb/cleanup-stuck-test.sql  # dọn
  docker exec ecommerce-postgres psql -U ecommerce -d tracking -f /tmp/agentdb/drop-readonly-role.sql       # gỡ tài khoản
  ```
  (Trong Git Bash, chạy `export MSYS_NO_PATHCONV=1` trước để đường dẫn `/tmp` không bị đổi.)

## Agent tự làm (không chỉ đề xuất)

Có `TRACKING_AGENT_URL` + `AGENT_SECRET` trong `.env` thì agent tự làm 3 việc (code `src/actions.ts` quyết định, AI chỉ viết lời giải thích):

1. **Gửi lại từ đầu** khi có người chở được mà đã lỡ lời mời. Người được mời nhận cửa sổ + chuông như mọi đơn mới.
2. **Nhắn người chở đủ chỗ nhưng tắt "Nhận việc"**: trang `/shipper` hiện "Kho … đang cần bạn" + nút **Bật nhận việc**. Agent không bật hộ, không nhận đơn thay ai.
3. **Báo kho** trên trang `/hub` (khung "Trợ lý điều phối"): đã làm gì, đề xuất, và nếu không ai chở được thì kho cần thêm loại người chở nào.

Máy chủ tự chặn: mỗi lượt tối đa 2 lần gửi lại, cách nhau 10 phút; mỗi người chở bị nhắn 1 lần/lượt, 3 lần/giờ.

Thử cả luồng trên `tracking_test` (không đụng hệ thống thật):

```bash
npm run test-tracking                 # bật bản thử tracking-service (code mới, không nối Kafka)
# dựng lượt kẹt: xem phần "Chạy trên database" (seed-stuck-test.sql)
npm run docker -- gemini              # agent tự làm
docker cp scripts/test-flow.mjs agent-test-tracking:/tmp/
docker exec agent-test-tracking node /tmp/test-flow.mjs see <mã lượt Q7>   # kho/shipper thấy gì
docker exec agent-test-tracking node /tmp/test-flow.mjs play               # từ chối, bật nhận việc, nhận đơn
npm run test-tracking -- stop
```

## Đọc code theo thứ tự
1. `src/data.ts`: dữ liệu giả (kho, người chở, lượt giao, lời mời), mô phỏng các bảng thật.
2. `src/tools.ts`: **công cụ**. Mỗi công cụ có phần mô tả gửi cho Claude và hàm chạy thật ở máy bạn.
3. `src/agent.ts`: **bộ não + vòng lặp**. Đọc hàm `askAgent()`.
4. `src/checks.ts`: **code kiểm tra lại AI** (soát từng người chở AI nhắc tới), **đề xuất theo luật** khi mọi mô hình đều lỗi, và gắn tên thật vào mã khi hiện cho kho (AI chỉ thấy mã, không thấy tên).

Bản Gemini tự đổi mô hình khi quá tải: `gemini-3.8-flash` → `gemini-3.5-flash` → `gemini-3.1-flash-lite` → đề xuất theo luật.

## Vòng lặp trong một câu
Gửi cho Claude, rồi xem Claude trả lời gì:
- Nếu Claude xin gọi công cụ, chương trình chạy công cụ đó, gửi kết quả lại cho Claude, rồi lặp lại.
- Nếu Claude trả lời xong, dừng vòng lặp và in đề xuất ra.

## Tình huống có sẵn trong dữ liệu
- `d-6c1a`: 12 kiện từ Quận 7 đi Đồng Nai, chờ 25 phút. SP-012 đã từ chối, SP-015 để hết giờ. XT-003 chỉ còn trống 10 chỗ. XT-008 của kho Đồng Nai đang chạy về Đồng Nai, còn nhiều chỗ nhưng đang tắt "Nhận việc".
- `d-cb58`: chặng cuối ở Đồng Nai, nhưng kho không có shipper nào đang bật "Nhận việc".

## Thử thay đổi để hiểu thêm
- Đổi `onDuty` của XT-008 thành `true` trong `data.ts` rồi chạy lại: đề xuất sẽ khác.
- Xoá công cụ `xem_xe_dang_toi_kho` khỏi `toolDefinitions`: agent không thấy XT-008 nữa.
- Sửa lời dặn `SYSTEM` trong `agent.ts`, ví dụ bắt trả lời bằng tiếng Anh.

## Chạy thật (từ 2026-12-25)

Agent đọc database `tracking` thật và gọi `http://tracking-service:3011` (cấu hình thử cũ ở `.env.test-backup`).

- Bật chạy nền (tự bật lại khi Docker khởi động lại): `AGENT_DETACH=1 node scripts/docker-run.mjs watch`
- Xem agent đang làm gì: `docker logs -f agent-demo-watch`
- Dừng hẳn: `docker rm -f agent-demo-watch`

## Thử trên hệ thống thật

`scripts/live-chains.mjs` chạy 10 chuỗi đơn thật (đặt, xác nhận, giao, nhận / từ chối / lỡ lời mời) bằng tài khoản `agent-test-*`.
Chụp dữ liệu trước bằng `D:/DA2/backups/demo/snapshot.sh` (với `NO_LATEST=1`) và khôi phục sau bằng `rollback.sh --apply <ID>`.
Khi thử nên cho agent chạy nhanh: `AGENT_DETACH=1 AGENT_INTERVAL_MIN=1 AGENT_STUCK_MIN=3 node scripts/docker-run.mjs watch`.

## Tự giao và gom đơn (mặc định TẮT)

- Quyết định: `src/grouping.ts` (tính toán thuần, kiểm tra bằng `npm test`). Gọi máy chủ: `src/auto-dispatch.ts`. Không gọi AI.
- Bật: `AGENT_AUTO_DISPATCH=1` trong `.env`, rồi chạy lại `watch`. Tắt: bỏ dòng đó.
- Chạy đúng một lần để thử: `AGENT_AUTO_DISPATCH=1 npm run docker -- dispatch`. **Lệnh này giao thật** trên máy chủ mà `TRACKING_AGENT_URL` trỏ tới.
- Máy chủ phải là bản có `/internal/agent/queue` (migration 0005).
- Kho vừa huỷ giao, hoặc giao khách thất bại: agent không đụng tới, kho tự giao tay.

## Đơn giao muộn
Ngày hẹn được lưu lúc tạo vận đơn và không đổi: cùng tỉnh 1 ngày, đường đi tới 350 km là 3 ngày, xa hơn 5 ngày, từ nước ngoài 7 ngày (tính hết ngày đó, giờ Việt Nam). Qua ngày đó là muộn.

- Mỗi vòng của `watch`, agent báo kho đang phụ trách: kiện nào muộn mấy ngày và nên làm gì. Mỗi kiện báo một kho một lần trong 24 giờ. Không gọi AI.
- Bật: `AGENT_LATE_ORDERS=1` trong `.env`, rồi tạo lại container `watch`. Chạy một lần: `AGENT_LATE_ORDERS=1 npm run docker -- late` (**báo thật** cho kho).
- Lời khuyên: `src/late.ts`. Luật ngày hẹn: `trackingServices/src/routing/promise.ts` (cần migration 0006).

## Dự báo thiếu người
Mỗi vòng, agent so số kiện cần chở trong 24 giờ tới của từng kho (giao tới khách, chở tới kho kế tiếp, lấy ở shop) với sức chở còn trống của người đang nhận việc. Thiếu thì báo kho, mỗi kho một lần trong 3 giờ. Máy chủ tính lại trước khi ghi. Không gọi AI.

- Bật: `AGENT_FORECAST=1` trong `.env`, rồi tạo lại container `watch`. Cần migration 0007.
- Giờ cao điểm: `AGENT_PEAK_HOURS=1`, mặc định tắt. Chỉ chạy với kho có ít nhất 14 ngày có hàng và 200 kiện trong 28 ngày. Luật: `src/forecast.ts`.

## Chia đơn bằng thuật toán, xử lý lượt kẹt bằng LangGraph (mặc định TẮT)
Máy chủ tính sẵn vài phương án chia đơn cho cả kho, agent chỉ chọn và gửi đi. Địa chỉ khách không rời máy chủ, AI chỉ thấy mã người chở, số kiện, km, phút và số đơn trễ.

- `AGENT_PLANNER=1`: chia theo phương án máy chủ. Máy chủ phải có `/internal/agent/plans`. Máy chủ không trả lời được thì agent tự quay về cách gom cũ.
- `AGENT_PLANNER_AI=1`: AI chọn khi các phương án gần bằng nhau. Kết quả so sánh cho thấy gần như không lợi hơn, nên để tắt.
- `AGENT_BRAIN=langgraph`: lượt kẹt chạy bằng `src/stuck-graph.ts`. Có thêm `AGENT_PLANNER=1` thì chia nhỏ được lượt kẹt.
- Tắt: bỏ các dòng trên rồi tạo lại container `watch`.
- So sánh các cách: `scripts/compare/`, kết quả ở `KET-QUA-SO-SANH.md`.

## Shipper từ chối có lý do

- `AGENT_NEXT=1` (cần `AGENT_AUTO_DISPATCH=1`, máy chủ có migration 0011): chuyến bị từ chối được chia theo hướng, giảm số kiện, chờ người hẹn lại, hoặc mời shipper rảnh của kho gần đây. Chỉ shipper đó cần đồng ý.
- `AGENT_NEXT_READ=1`: AI đọc lý do gõ bằng chữ. `AGENT_NEXT_AI=1`: AI chọn bước. Bỏ trống cả hai thì không gọi AI.
- Kho là bước cuối cùng với mọi agent: lượt kẹt thì chia, mời lại, nhắn người chở trước (`src/hub-last.ts`, chờ 15 phút); đơn muộn thì nhắc người đang giữ kiện trước, chờ theo quãng đường và số điểm họ còn phải ghé (`waitFor` trong `src/late.ts`); thiếu người thì mời người đang nghỉ trước 20 phút, chỉ từ 7 giờ tới 20 giờ. Máy chủ cần migration 0012.
- AI không trả lời (hết lượt, quá tải) thì code làm thay ngay. Hỏng 2 lần liền thì nghỉ gọi AI 15 phút rồi tự thử lại: `src/ai-rest.ts`.
- Code: `src/next-pass.ts` (vòng chạy), `src/next-graph.ts` (LangGraph). Kết quả so sánh: `KET-QUA-SO-SANH.md`.
