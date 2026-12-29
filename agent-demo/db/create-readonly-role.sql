-- Tài khoản CHỈ ĐỌC cho agent. Chạy bằng tài khoản quản trị, truyền mật khẩu qua biến :pw
--   psql -U ecommerce -d tracking -v pw=<mật khẩu> -f create-readonly-role.sql
-- Gỡ bỏ: drop-readonly-role.sql

CREATE ROLE agent_readonly LOGIN PASSWORD :'pw' CONNECTION LIMIT 3;
-- Mọi giao dịch của tài khoản này đều ở chế độ chỉ đọc, kể cả khi ai đó lỡ gửi lệnh sửa.
ALTER ROLE agent_readonly SET default_transaction_read_only = on;
-- Một câu truy vấn không được chạy quá 5 giây, để agent không làm chậm database.
ALTER ROLE agent_readonly SET statement_timeout = '5s';

GRANT CONNECT ON DATABASE tracking, tracking_test TO agent_readonly;

-- Quyền đọc trong database tracking (thật)
\connect tracking
GRANT USAGE ON SCHEMA public TO agent_readonly;
GRANT SELECT ON hubs, shippers, dispatches, dispatch_items, dispatch_offers, shipment_legs TO agent_readonly;
-- Bảng shipments có tên và địa chỉ khách: chỉ cho đọc 2 cột id và status.
GRANT SELECT (id, status) ON shipments TO agent_readonly;

-- Quyền đọc giống hệt trong database tracking_test (để thử)
\connect tracking_test
GRANT USAGE ON SCHEMA public TO agent_readonly;
GRANT SELECT ON hubs, shippers, dispatches, dispatch_items, dispatch_offers, shipment_legs TO agent_readonly;
GRANT SELECT (id, status) ON shipments TO agent_readonly;
