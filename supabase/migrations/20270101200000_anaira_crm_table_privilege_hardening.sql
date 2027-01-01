-- Ensure CRM secrets and event payloads are inaccessible to browser roles.
BEGIN;
REVOKE ALL ON TABLE public.anaira_crm_connections FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.anaira_crm_event_contracts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.anaira_crm_integration_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.anaira_crm_webhook_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.anaira_crm_integration_logs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.anaira_crm_reconciliation FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.anaira_crm_field_mappings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.anaira_crm_connections TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.anaira_crm_event_contracts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.anaira_crm_integration_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.anaira_crm_webhook_events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.anaira_crm_integration_logs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.anaira_crm_reconciliation TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.anaira_crm_field_mappings TO service_role;
COMMIT;
