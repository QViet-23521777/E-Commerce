-- Gỡ hẳn tài khoản chỉ đọc của agent.
--   psql -U ecommerce -d tracking -f drop-readonly-role.sql

\connect tracking
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM agent_readonly;
REVOKE ALL ON SCHEMA public FROM agent_readonly;

\connect tracking_test
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM agent_readonly;
REVOKE ALL ON SCHEMA public FROM agent_readonly;

\connect tracking
REVOKE CONNECT ON DATABASE tracking, tracking_test FROM agent_readonly;
DROP ROLE agent_readonly;
