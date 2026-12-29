-- Cho agent đọc TÊN người chở, và CHỈ tên người chở.
-- Bảng users còn có mật khẩu, OTP, token... nên không cấp quyền cả bảng.
-- Thay vào đó tạo một view (bảng ảo) chỉ gồm id + tên của tài khoản role "shipper".
-- Tên chỉ dùng để HIỆN cho kho, không bao giờ gửi cho AI.
--   psql -U ecommerce -d ecommerce_users -f grant-driver-names.sql
-- Gỡ: DROP VIEW agent_driver_names; REVOKE CONNECT ON DATABASE ecommerce_users FROM agent_readonly;

CREATE OR REPLACE VIEW agent_driver_names AS
SELECT u.id::text AS user_id, u.name
FROM users u JOIN roles r ON r.id = u.role_id
WHERE r.name = 'shipper';

GRANT CONNECT ON DATABASE ecommerce_users TO agent_readonly;
GRANT USAGE ON SCHEMA public TO agent_readonly;
GRANT SELECT ON agent_driver_names TO agent_readonly;
