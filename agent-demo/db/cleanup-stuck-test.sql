-- Dọn mọi dòng gắn nhãn 'agent-test' trong database TRACKING_TEST.
--   psql -U ecommerce -d tracking_test -f cleanup-stuck-test.sql

-- An toàn: chỉ chạy trong tracking_test, không bao giờ trong database thật.
DO $$ BEGIN
  IF current_database() <> 'tracking_test' THEN
    RAISE EXCEPTION 'Chỉ được dọn trong tracking_test, đang ở %', current_database();
  END IF;
END $$;

-- Lời nhắn của agent, nhật ký và hàng đợi thông báo mà bản thử tracking-service ghi ra.
DELETE FROM agent_notes WHERE driver_id LIKE 'agent-test-%'
   OR dispatch_id IN (SELECT id FROM dispatches WHERE created_by LIKE 'agent-test-%');
DELETE FROM dispatch_log WHERE driver_id LIKE 'agent-test-%'
   OR dispatch_id IN (SELECT id FROM dispatches WHERE created_by LIKE 'agent-test-%');
DELETE FROM outbox WHERE payload::text LIKE '%agent-test-%'
   OR key IN (SELECT id::text FROM dispatches WHERE created_by LIKE 'agent-test-%');
DELETE FROM hub_staff WHERE user_id LIKE 'agent-test-%';
DELETE FROM dispatch_offers WHERE driver_id LIKE 'agent-test-%'
   OR dispatch_id IN (SELECT id FROM dispatches WHERE created_by LIKE 'agent-test-%');
DELETE FROM dispatches WHERE created_by LIKE 'agent-test-%';      -- dispatch_items xoá theo
DELETE FROM shipments WHERE order_id LIKE 'agent-test-%';         -- shipment_legs xoá theo
DELETE FROM shippers WHERE user_id LIKE 'agent-test-%';
