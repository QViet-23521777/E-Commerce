#!/bin/sh
# Vị trí GPS thử cho người chở thử (nhãn agent-test), ghi vào Redis giống cách trang /shipper gửi lên.
# Khoá tự hết hạn sau 2 giờ (người thật là 10 phút). Không trùng người chở thật nào.
#   sh db/seed-gps-test.sh
# Dọn ngay: docker exec ecommerce-redis redis-cli DEL gps:driver:agent-test-sp912 gps:driver:agent-test-sp915 gps:driver:agent-test-xt903 gps:driver:agent-test-xt908

TTL=7200
AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
set_pos() { docker exec ecommerce-redis redis-cli SET "gps:driver:$1" "{\"lat\":$2,\"lng\":$3,\"accuracy\":10,\"at\":\"$AT\"}" EX $TTL > /dev/null && echo "  $1 -> $2,$3"; }

# Kho Quận 7 ở 10.7329, 106.7217. Người tắt "Nhận việc" (SP-931, XT-911) không gửi vị trí.
set_pos agent-test-xt903 10.7356 106.7217   # ~0.3 km
set_pos agent-test-sp912 10.7437 106.7217   # ~1.2 km
set_pos agent-test-xt908 10.7518 106.7217   # ~2.1 km (đang chạy về Đồng Nai)
set_pos agent-test-sp915 10.7761 106.7217   # ~4.8 km
