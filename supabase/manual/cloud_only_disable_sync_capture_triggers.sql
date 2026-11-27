-- ANAIRA POS CLOUD-ONLY: read-only verification of retired sync capture.
-- Live project audit (2026-11-27) found zero ana ira_sync_capture triggers and
-- zero anaira_sync_events / anaira_sync_state tables. Do not drop or rename
-- the *_disabled_backup tables; they are retained historical backups.
SELECT n.nspname AS schema_name, c.relname AS table_name, t.tgname AS trigger_name
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal
  AND n.nspname = 'public'
  AND t.tgname = 'anaira_sync_capture'
ORDER BY 1, 2;

SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('anaira_sync_events', 'anaira_sync_state')
ORDER BY table_name;
