-- Dựng 2 lượt giao bị kẹt trong database TRACKING_TEST (không phải database thật).
-- Mọi dòng đều gắn nhãn 'agent-test' để dọn được: cleanup-stuck-test.sql
--   psql -U ecommerce -d tracking_test -f seed-stuck-test.sql
--
-- Giống tình huống của dữ liệu giả:
--   Lượt 1: 12 kiện Kho Quận 7 -> Kho Đồng Nai, chờ 25 phút. SP-912 từ chối, SP-915 để hết giờ.
--           XT-903 chỉ còn 10 chỗ. XT-908 (Đồng Nai) đang chạy về Đồng Nai, đủ chỗ nhưng tắt "Nhận việc".
--   Lượt 2: 3 kiện chặng cuối ở Kho Đồng Nai, chờ 40 phút. Shipper duy nhất SP-931 đang tắt "Nhận việc".

\set ON_ERROR_STOP on
BEGIN;

-- Chạy lại nhiều lần vẫn được: xoá bản cũ trước.
\ir cleanup-stuck-test.sql

-- Người chở (bảng shippers). Tên thật nằm ở database người dùng, ở đây chỉ có mã.
INSERT INTO shippers (user_id, hub_id, kind, code, plate, vehicle_type, capacity, load_base, on_duty)
SELECT v.user_id, h.id, v.kind, v.code, v.plate, v.vehicle_type, v.capacity, v.load_base, v.on_duty
FROM (VALUES
  ('agent-test-sp912', 'HCM-Q7', 'shipper', 'SP-912', '59X1-912.00', 'Xe máy', 30,  0,   true),
  ('agent-test-sp915', 'HCM-Q7', 'shipper', 'SP-915', '59X1-915.00', 'Xe máy', 30,  30,  true),
  ('agent-test-xt903', 'HCM-Q7', 'truck',   'XT-903', '51C-903.00',  'Xe tải', 100, 90,  true),
  ('agent-test-xt908', 'DNAI',   'truck',   'XT-908', '60C-908.00',  'Xe tải', 300, 220, false),
  ('agent-test-xt911', 'DNAI',   'truck',   'XT-911', '60C-911.00',  'Xe tải', 300, 0,   false),
  ('agent-test-sp931', 'DNAI',   'shipper', 'SP-931', '60X1-931.00', 'Xe máy', 30,  0,   false)
) AS v(user_id, hub, kind, code, plate, vehicle_type, capacity, load_base, on_duty)
JOIN hubs h ON h.code = v.hub;

-- Nhân viên kho thử, để xem trang /hub nhận lời nhắn của agent.
INSERT INTO hub_staff (user_id, hub_id)
SELECT v.user_id, h.id FROM (VALUES ('agent-test-kho-q7', 'HCM-Q7'), ('agent-test-kho-dnai', 'DNAI')) AS v(user_id, hub)
JOIN hubs h ON h.code = v.hub;

-- Hàm phụ tạm: tạo n kiện, mỗi kiện 1 chặng, trả về id các kiện.
CREATE TEMP TABLE agent_new (shipment_id uuid, grp text) ON COMMIT DROP;

-- Kiện đang được chở (để người chở có "số kiện đang giữ"):
--   SP-915 giữ 12 kiện đi khách quanh Quận 7, XT-903 giữ 90 kiện đi Đồng Nai, XT-908 giữ 40 kiện về Đồng Nai.
WITH plan(grp, n, carrier, from_hub, to_hub, mode) AS (VALUES
  ('held-sp915', 12, 'agent-test-sp915', 'HCM-Q7', NULL,   'last_mile'),
  ('held-xt903', 90, 'agent-test-xt903', 'HCM-Q7', 'DNAI', 'road'),
  ('held-xt908', 40, 'agent-test-xt908', 'HCM-Q7', 'DNAI', 'road')
), s AS (
  INSERT INTO shipments (order_id, status, current_leg_seq)
  SELECT 'agent-test-' || p.grp || '-' || i, 'in_transit', 1
  FROM plan p, generate_series(1, p.n) i
  RETURNING id, order_id
)
INSERT INTO shipment_legs (shipment_id, seq, from_hub_id, to_hub_id, mode, status, planned_min, carrier_id)
SELECT s.id, 1, hf.id, ht.id, p.mode, 'in_transit', 60, p.carrier
FROM s
JOIN plan p ON s.order_id LIKE 'agent-test-' || p.grp || '-%'
JOIN hubs hf ON hf.code = p.from_hub
LEFT JOIN hubs ht ON ht.code = p.to_hub;

-- Kiện đang nằm ở kho chờ người nhận: 12 kiện ở Quận 7 (đi Đồng Nai), 3 kiện ở Đồng Nai (đi khách).
WITH plan(grp, n, from_hub, to_hub, mode) AS (VALUES
  ('stuck-1', 12, 'HCM-Q7', 'DNAI', 'road'),
  ('stuck-2', 3,  'DNAI',   NULL,   'last_mile')
), s AS (
  INSERT INTO shipments (order_id, status, current_leg_seq)
  SELECT 'agent-test-' || p.grp || '-' || i, 'at_hub', 1
  FROM plan p, generate_series(1, p.n) i
  RETURNING id, order_id
), legs AS (
  INSERT INTO shipment_legs (shipment_id, seq, from_hub_id, to_hub_id, mode, status, planned_min)
  SELECT s.id, 1, hf.id, ht.id, p.mode, 'pending', 60
  FROM s
  JOIN plan p ON s.order_id LIKE 'agent-test-' || p.grp || '-%'
  JOIN hubs hf ON hf.code = p.from_hub
  LEFT JOIN hubs ht ON ht.code = p.to_hub
  RETURNING shipment_id
)
INSERT INTO agent_new
SELECT s.id, split_part(s.order_id, '-', 4) FROM s;  -- grp = '1' hoặc '2'

-- 2 lượt giao đang kẹt (bảng dispatches). created_by gắn nhãn agent-test.
INSERT INTO dispatches (hub_id, to_hub_id, leg_kind, status, round, created_by, created_at)
SELECT hf.id, ht.id, v.leg_kind, 'waiting', 1, 'agent-test-' || v.grp, now() - make_interval(mins => v.age)
FROM (VALUES ('1', 'HCM-Q7', 'DNAI', 'transfer', 25), ('2', 'DNAI', NULL, 'last_mile', 40))
  AS v(grp, from_hub, to_hub, leg_kind, age)
JOIN hubs hf ON hf.code = v.from_hub
LEFT JOIN hubs ht ON ht.code = v.to_hub;

INSERT INTO dispatch_items (dispatch_id, shipment_id, leg_seq)
SELECT d.id, n.shipment_id, 1
FROM agent_new n JOIN dispatches d ON d.created_by = 'agent-test-' || n.grp;

-- Lịch sử lời mời của lượt 1: SP-912 từ chối, SP-915 (đang bận) để hết giờ.
INSERT INTO dispatch_offers (dispatch_id, round, driver_id, was_busy, status, expires_at, created_at, answered_at)
SELECT d.id, 1, v.driver, v.busy, v.status, now() - make_interval(mins => v.ago - 5), now() - make_interval(mins => v.ago), now() - make_interval(mins => v.ago - 1)
FROM (VALUES ('agent-test-sp912', false, 'declined', 25), ('agent-test-sp915', true, 'expired', 24))
  AS v(driver, busy, status, ago)
JOIN dispatches d ON d.created_by = 'agent-test-1';

COMMIT;

SELECT 'Đã dựng: ' || count(*) || ' lượt kẹt' FROM dispatches WHERE created_by LIKE 'agent-test-%';
