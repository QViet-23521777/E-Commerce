# Kết quả so sánh cách chia đơn (31/12/2026)

**Kết luận: dùng thuật toán để chia mọi đơn và để chọn cách xử lý đơn kẹt. AI chỉ nên viết lời khuyên khi chưa giao được ngay (xem phần 20 ca ở cuối).**

Dữ liệu giả, chạy trên máy tính, chưa phải đơn thật.

## Năm cách, cộng 15 tình huống

| Cách | Km | Chuyến | Đơn trễ | Phút chờ mỗi khách | Lần hỏi AI | Thời gian tính mỗi bài |
|---|---|---|---|---|---|---|
| Cách đang chạy | 1.322 | 110 | 12 | 53 | 0 | dưới 1 giây |
| Thuật toán | 806 | 52 | 2 | 44 | 0 | dưới 1 giây |
| Thuật toán, AI chọn khi khó | 799 | 51 | 2 | 46 | 7 | 10 giây |
| Thuật toán, luôn hỏi AI | 797 | 51 | 2 | 47 | 14 | 21 giây |
| AI tự chia | 899 | 45 | 9 | 63 | 20 | 33 giây |

- AI chọn giúp bớt khoảng 1% km nhưng khách chờ lâu hơn 2 đến 3 phút.
- AI tự chia có 2 lần trả lời sai luật.
- Mỗi tình huống chỉ chạy một lần với Gemini bản miễn phí. Chênh lệch 1% có thể do may rủi.

## Thuật toán so với cách đang chạy, 40 bài ngẫu nhiên

3.747 còn 2.119 km, 292 còn 114 chuyến, đơn trễ 8 còn 6, khách chờ trung bình 57 còn 49 phút. Tốt hơn hẳn ở 33 bài, kém hẳn ở 3 bài.

## Tình huống đông và lạ (cách đang chạy → thuật toán)

| Tình huống | Km | Chuyến | Đơn trễ | Phút chờ |
|---|---|---|---|---|
| 300 đơn cùng lúc, 12 shipper | 662 → 594 | 35 → 24 | 0 → 2 | 120 → 124 |
| 400 đơn trong 2 giờ, 14 shipper | 1.504 → 1.342 | 78 → 49 | 41 → 17 | 164 → 151 |
| 45 đơn một chung cư | 12 → 6 | 2 → 1 | 0 → 0 | 74 → 124 |
| Ai cũng gần đầy xe | 98 → 57 | 10 → 6 | 4 → 0 | 72 → 24 |
| 40 đơn, 1 shipper | 141 → 97 | 10 → 2 | 3 → 3 | 239 → 204 |
| 30 đơn gấp | 73 → 60 | 8 → 6 | 7 → 0 | 32 → 28 |
| Đơn lẻ xa bốn phía | 78 → 78 | 4 → 4 | 0 → 0 | 47 → 47 |
| Một nửa không ghim vị trí | 95 → 91 | 13 → 12 | 0 → 0 | 32 → 31 |
| Shipper từ chối một nửa | 81 → 58 | 8 → 3 | 0 → 0 | 56 → 67 |

**Chỗ thuật toán kém hơn**
- 300 đơn cùng lúc: trễ 2 đơn, việc giao xong muộn hơn 62 phút.
- Chung cư: ít xe hơn nhưng khách chờ lâu hơn 50 phút.
- Shipper hay từ chối: khách chờ lâu hơn 11 phút.
- 400 đơn trong 2 giờ: giao xong muộn hơn 36 phút.

## Lượt kẹt, 6 tình huống có đáp án viết trước

Làm đúng: bản cũ 5/6, bản LangGraph 6/6. Bản cũ sai ở ca cần chia nhỏ vì nó không có cách làm đó, nên điểm hơn đến từ công cụ mới chứ không phải AI giỏi hơn.
Lời nhắn đủ ý: bản cũ 4/6, bản LangGraph 4/6. LangGraph chậm hơn ở ca chia nhỏ, 27 giây so với 7 giây.
Gemini không trả lời dùng được thì luật viết sẵn làm thay: bản cũ 2 lần, LangGraph 2 lần.

## Giới hạn
Km là đường chim bay nhân 1,3, xe chạy đều 25 km/giờ, mỗi điểm dừng 5 phút, không có kẹt xe. Kết quả thật sẽ khác.

## Đơn kẹt, 20 ca: thuật toán so với LangGraph (bản đo sau, thay cho kết luận của phần 6 ca)

Cả hai dùng cùng danh sách cách xử lý. LangGraph chạy 2 lần mỗi ca, tổng 40 lượt. Mã: `scripts/compare/run-stuck20.ts`, kết quả gốc: `scripts/compare/stuck20-*.json`.

| Chỉ số | Thuật toán | LangGraph |
|---|---|---|
| Chọn đúng việc | 20/20 | 40/40 |
| Hai lần chạy chọn giống nhau | luôn giống | 20/20 ca |
| Lời nhắn đúng và đủ ý (đọc tay) | 18/20 | 36/40 |
| Thời gian giữa bảng | dưới 1 mili giây | khoảng 10 giây, lâu nhất 50 giây |
| Lần gọi AI mỗi ca | 0 | khoảng 6, trong đó 1 lần lỗi |
| Phải quay về câu viết sẵn | không áp dụng | 2/40 |

- Thuật toán, 2 lời nhắn chưa đủ (ca 13, 19): chỉ khuyên tách một phần, không nói phần còn lại cần thêm người.
- LangGraph, 2 lời nhắn sai (ca 6 và 8, lần 1): đã mời lại hoặc đã chia ba nhưng không nói với kho. 2 lời nhắn yếu (ca 3 và 15, lần 2): nêu sai lý do, hoặc khuyên nhờ người bật nhận việc trong khi không còn ai.
- Máy chấm tự động báo sai thêm 6 câu chia nhỏ của thuật toán. Đó là lỗi của máy chấm: nó so chỗ trống với cả lượt chứ không phải phần được chia.
- Chỉ 12 ca có từ hai cách để chọn, 8 ca còn lại chỉ có một cách. Đáp án do cùng người viết code đặt ra. Nên điểm chọn đúng tuyệt đối không chứng tỏ bên nào giỏi hơn.
- Mô hình gemini-3.5-flash lỗi ở cả 40 lượt, mọi câu trả lời là của gemini-3.1-flash-lite. Thời gian đã trừ phần chờ giãn cách khi đo, còn tính cả 5 giây thử lại.

Đề nghị: code chọn và làm ngay, câu "đã mời lại / đã chia nhỏ" do code viết. AI chỉ viết lời khuyên khi chưa giao được ngay.

## Đơn kẹt nhiều bước, 24 ca khó (12 kiểu, 2 bộ dữ liệu)

Vòng lặp LangGraph `src/stuck-loop.ts`: quyết định, làm luôn, chờ kết quả, chưa xong thì tính tiếp. Chỉ chạy với thế giới giả (`scripts/compare/loop-world.ts`), chưa nối vào máy chủ. Shipper có tính nết ẩn. Công thức điểm chốt trước khi chấm: 30 mỗi đơn không giao được, 1 mỗi km, 3 mỗi chuyến, 0,5 mỗi phút trễ hạn, 1 mỗi lần mời hoặc nhắn, 0,005 mỗi phút khách chờ.

| Chỉ số | Thuật toán đơn giản | Thuật toán rút kinh nghiệm | AI tự nghĩ | AI + luật |
|---|---|---|---|---|
| Đơn giao được | 561/684 | 644/684 | 428/684 | 644/684 |
| Ca giao hết | 18 | 21 | 7 | 21 |
| Km | 1.065 | 1.263 | 782 | 1.200 |
| Chuyến | 71 | 90 | 55 | 91 |
| Đơn trễ, phút trễ | 4, 10 | 4, 10 | 14, 325 | 6, 114 |
| Lần làm phiền | 205 | 187 | 177 | 204 |
| Việc sai luật bị chặn | 0 | 0 | 102 | 0 |
| Chi phí trung bình (thấp là tốt) | 225 | 132,1 | 380,9 | 132,4 |
| Lần gọi AI | 0 | 0 | 256 | 137 |

- AI + luật so với thuật toán rút kinh nghiệm: hơn 10 ca, kém 8, ngang 6. Hơn khi có người trống nhiều chỗ sắp về; kém ở đơn gấp và khi không ai nhận.
- 5 trong 48 lượt AI có lần gọi lỗi. Bỏ các ca đó ra thì thứ tự không đổi (115,2 / 117,6 / 227,2 / 346,3).
- Chạy lại lần hai để đo ổn định thì hết hạn mức Gemini, mọi lần gọi đều lỗi. Nên CHƯA đo được AI có trả lời giống nhau giữa hai lần không. Nhưng biết được khi mất Gemini: AI tự nghĩ giao 0/342, AI + luật vẫn giao 317/342, bằng thuật toán.
- Hai thuật toán chạy thêm 240 ca khác: 5.643 và 6.474 trên 6.840 kiện, chi phí 225,2 và 132,6.
- Giới hạn: mô hình gemini-3.5-flash-lite là bản nhẹ; AI tự nghĩ chạm trần 15 lần gọi ở 10 ca; tính nết shipper do người viết đặt ra.

## Hết cách thì hỏi lý do và mượn kho lân cận, 40 ca (20 kiểu, bộ dữ liệu 3 và 4)

Thêm hai việc: hỏi shipper vì sao từ chối rồi mời lại đúng điều kiện họ nói; hỏi mượn người của kho lân cận (kho đó có quyền từ chối, km đi và về được tính vào chi phí). Code thử hết cách rồi mới dùng hai việc này. Code chốt trước khi chấm. Chỉ là thế giới giả: `scripts/compare/{more-world,more-ways,run-more}.ts`.

| Chỉ số | Rút kinh nghiệm | + mượn kho | + hỏi lý do | + cả hai |
|---|---|---|---|---|
| Đơn giao được | 904/1075 | 1035 | 992 | 1060 |
| Ca giao hết | 27/40 | 37 | 34 | 38 |
| Km | 1.854 | 2.534 | 2.032 | 2.537 |
| Đơn trễ, phút trễ | 11, 140 | 13, 158 | 5, 55 | 4, 38 |
| Lần làm phiền | 367 | 405 | 460 | 492 |
| Chi phí trung bình | 205,6 | 127,1 | 146,8 | 109,7 |
| Mượn được / hỏi mượn | 0 | 29/43 | 0 | 25/34 |

- Trong bảng này CODE đọc câu trả lời. Câu ở đây dễ: code đọc đúng 85/86, kết quả bằng mức đọc đúng tuyệt đối, nên AI không thể hơn. Hai lần chạy với AI đều hỏng hết vì hết 500 lượt/ngày của gemini-3.5-flash-lite, không dùng làm kết quả.
- Bài đọc riêng, 40 câu lắt léo (`read-hard.ts`), mô hình gemma-4-26b-a4b-it: AI tự đọc được 36 và 28 câu ở hai lần (còn lại gọi lỗi), đúng 26/36 và 22/28; code trên cùng những câu đó đúng 9/36 và 10/28. 24 câu AI đọc cả hai lần thì 21 câu giống nhau. 14 đến 18 giây mỗi lần gọi 4 câu.
- Giới hạn: tính người, câu trả lời và tỉ lệ kho cho mượn (65%) đều do người viết đặt ra; 8 kiểu ca mới được viết riêng để ai cũng từ chối, nên mức tăng ngoài thật sẽ nhỏ hơn.

## Nút lý do, kiểm tra lý do, mượn shipper kho bên (2027-01-01)

Giả lập, 48 ca mỗi bộ gồm 2 seed. Cách shipper trả lời do tôi đặt ra, không phải số liệu thật. Mô hình: gemma-4-26b-a4b-it.
Cột "mời": số lần mời hoặc nhắn shipper.

Bộ 7, 8 (1226 kiện, có 50 câu gõ chữ), dùng code sau khi sửa:

| Cách | Giao được | Ca giao hết | Km | Kiện muộn | Mời |
|---|---|---|---|---|---|
| Thuật toán cũ | 998 | 30/48 | 2036 | 5 (20 phút) | 394 |
| Tin nút bấm, không kiểm tra | 1208 | 46/48 | 2811 | 3 (16 phút) | 392 |
| Có kiểm tra, code chọn | 1208 | 46/48 | 2795 | 3 (16 phút) | 392 |
| + AI đọc chữ, code chọn | 1223 | 47/48 | 2822 | 3 (16 phút) | 381 |
| + AI đọc chữ và chọn | 1223 | 47/48 | 2720 | 10 (52 phút) | 384 |

Bộ 5, 6 (1208 kiện, không có câu gõ chữ nào vì số ngẫu nhiên của bộ này không sinh ra): cũ 1017 kiện; code chọn 1188 kiện, 2631 km;
AI chọn, hai lượt: 1188 kiện, 2492 và 2454 km. Hai lượt AI chọn khác nhau ở 20/48 ca.

- AI đọc chữ: thêm 15 kiện, nhưng 12 kiện đến từ đúng một ca. Đọc được 30/47 câu (lượt kia 27/45).
- AI chọn: bớt khoảng 4–7% km, nhưng ở bộ 7, 8 muộn nhiều hơn. Lỗi hoặc không đọc được: 14/107, 27/113, 36/183 lần gọi.
- Quyết định: `AGENT_NEXT=1`, `AGENT_NEXT_READ=1`; để `AGENT_NEXT_AI` tắt.
- Bản đã chốt để chấm (`refusals-frozen.ts`) khác bản đang dùng ở một chỗ: người chỉ đi một hướng được xếp trước. Sửa sau khi thử trên trình duyệt, không phải sau khi xem điểm; trên bộ 7, 8 hai bản cho điểm bằng nhau.
