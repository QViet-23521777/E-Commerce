# Ý tưởng agent tiếp theo cho phần giao hàng

Viết ngày 2026-12-25. Dán phần "Lời nhắn cho phiên mới" ở cuối file vào phiên Claude mới để làm tiếp.

## Agent đã có: "đơn kẹt" (đang chạy thật)

- Tìm lượt giao chưa ai nhận quá 15 phút, gửi lại từ đầu, nhắn người đang tắt "Nhận việc", báo kho.
- Code nằm ở `agent-demo/`, phần máy chủ ở `be-e.commerce/services/trackingServices/src/dispatch/agent.ts`.
- Chạy nền: container `agent-demo-watch`.

**Khuôn mẫu nên giữ cho mọi agent mới:**

1. **Code quyết định, AI chỉ giải thích.** Việc gì được làm do code chọn theo luật. AI (Gemini miễn phí) chỉ viết lời giải thích. AI lỗi thì dùng câu trả lời theo luật.
2. **Đọc bằng tài khoản chỉ đọc** (`agent_readonly`). **Ghi qua đường riêng có khoá riêng** (`AGENT_SECRET`), không dùng khoá nội bộ của hệ thống.
3. **Máy chủ tự giới hạn số lần làm.** Agent lỗi cũng không spam ai được.
4. **Không làm thay con người những việc họ phải chịu trách nhiệm**: nhận đơn, bật "Nhận việc", hoàn tiền.
5. **Không gửi dữ liệu khách hàng** (tên, địa chỉ, số điện thoại) cho AI miễn phí. Chỉ gửi mã.
6. **Thử trên `tracking_test` trước.** Thử trên hệ thống thật thì chụp dữ liệu trước (`D:/DA2/backups/demo/snapshot.sh`) và khôi phục sau.

## Các agent có thể làm (xếp từ dễ tới khó)

| # | Tên | Làm gì | Ai được báo | Độ khó |
|---|---|---|---|---|
| 1 | **Gom đơn** | Thấy nhiều kiện ở một kho cùng đi tới một nơi thì đề xuất gom thành một lượt giao, ví dụ "gom 8 kiện đi Thủ Đức". Kho bấm một nút để giao. | Kho | Dễ, chỉ đọc dữ liệu đang có |
| 2 | **Đơn trễ** | Thấy kiện nằm ở kho quá lâu, hoặc "đang giao" quá lâu, thì báo kho và báo người mua "đơn của bạn đang chậm" (chỉ báo tình trạng, không lộ dữ liệu). | Kho, người mua | Dễ, vừa |
| 3 | **Báo cáo cuối ngày** | Mỗi tối tóm tắt cho từng kho: bao nhiêu kiện vào ra, lượt nào kẹt lâu nhất, người chở nào làm nhiều nhất. | Kho, admin | Dễ |
| 4 | **GPS bất thường** | Thấy người chở đứng yên quá lâu, đi sai hướng hoặc mất GPS trong khi đang giữ hàng thì báo kho. | Kho | Vừa, cần quyền đọc `shipper_locations` |
| 5 | **Giao không được** | Khi shipper báo giao thất bại, đề xuất lịch giao lại, nhắn người mua chọn giờ, gợi ý shipper cho lần sau. | Người mua, kho | Vừa |
| 6 | **Dự báo thiếu người** | Dựa vào số đơn đang tới, báo trước 1–2 giờ: "Kho Quận 7 sắp thiếu 1 xe tải", rồi nhắn sẵn người đang nghỉ. | Kho, người chở | Vừa, khó |
| 7 | **"Đơn tôi đâu?"** | Người mua hỏi trong chat, agent đọc vận đơn rồi trả lời: đang ở kho nào, dự kiến khi nào tới. | Người mua | Khó: phải giữ kín dữ liệu và chặn câu hỏi lạ |
| 8 | **Duyệt yêu cầu đổi khu vực** | Khi shipper xin đổi khu vực (phase 2), tóm tắt cho admin: kho cũ có thiếu người không, kho mới có cần không. Admin vẫn là người bấm duyệt. | Admin | Vừa, cần phase 2 xong trước |

**Đã chốt lại 2026-12-29, làm theo thứ tự:**

1. **Tự giao và gom đơn** (thay cho số 1): code đã xong, đang TẮT, chưa đưa lên hệ thống thật. Kho không cần bấm. Giao ngay, không ai nhận thì gom kiện cùng hướng rồi mời lại. Thiết kế: `docs/superpowers/specs/2026-12-29-agent-tu-giao-gom-don-design.md`.
2. **Đơn trễ** (số 2): lưu một ngày hẹn cố định lúc tạo vận đơn, tính theo quãng đường; qua ngày đó là muộn. Không dùng `eta` vì nó bị tính lại sau mỗi lần quét. Số ngày cụ thể chưa chốt.
3. **Dự báo thiếu người + đổi khu vực** (số 6 và 8, dùng kết quả gom đơn): chỉ được đổi khi không còn kiện, hoặc mọi kiện còn lại đều tới khu mới. Chỉ hiện những khu chọn được. Admin duyệt, và kiểm tra lại luật lúc duyệt.

## Đã thử trên hệ thống thật (2026-12-25)

- 10 chuỗi đơn thật bằng tài khoản `agent-test-*`, script `scripts/live-chains.mjs`, kết quả ở `scripts/live-chains-*.log`.
  Dữ liệu đã khôi phục về bản chụp `20261225-201152`.
- Tìm và sửa một lỗi: gửi lại bị máy chủ hoãn ("chưa đủ 10 phút") thì agent không bao giờ thử lại.
  Đã sửa trong `src/actions.ts` và `src/watch.ts`, và đã thử lại thành công.
- Khi thử có thể hạ mốc "kẹt" xuống: `AGENT_STUCK_MIN=3` (mặc định 15).
- `agent-demo/` chưa được commit.
- Còn các database `*_after_demo` (dữ liệu lúc thử). Xoá bằng `rollback.sh --purge` khi chủ dự án đồng ý.
- Biết trước: agent tính chỗ trống của người chở theo số kiện đang giữ, không theo `load_base`.

## Lời nhắn cho phiên mới

> Tôi đang học làm agent. Đọc `D:/DA2/E-Commerce/agent-demo/Y-TUONG-AGENT.md` và `agent-demo/README.md` để biết agent "đơn kẹt" đã làm thế nào. Giờ tôi muốn làm agent số __ trong bảng. Giữ đúng khuôn mẫu trong file, chỉ dùng Gemini miễn phí, thử trên `tracking_test` trước, giải thích cho tôi bằng tiếng Việt đơn giản.
