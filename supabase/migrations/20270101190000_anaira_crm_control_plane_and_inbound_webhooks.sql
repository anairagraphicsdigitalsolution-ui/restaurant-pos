-- Complete the Restaurant SaaS CRM Integration Hub control plane.
-- All credentials and integration payloads remain service-role-only.

BEGIN;

ALTER TABLE public.anaira_crm_connections
  ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS sync_mode text NOT NULL DEFAULT 'event_driven',
  ADD COLUMN IF NOT EXISTS retry_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS max_retry_attempts integer NOT NULL DEFAULT 8,
  ADD COLUMN IF NOT EXISTS retry_backoff_seconds integer NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS dead_letter_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS webhook_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS event_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS field_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS event_allowlist jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS last_health_check_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_health_status text,
  ADD COLUMN IF NOT EXISTS last_reconciliation_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_reconciliation_status text,
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.anaira_crm_integration_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  connection_id uuid NOT NULL REFERENCES public.anaira_crm_connections(id) ON DELETE CASCADE,
  integration_code text NOT NULL DEFAULT 'anaira-crm',
  policy jsonb NOT NULL DEFAULT '{}'::jsonb,
  capabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
  event_allowlist jsonb NOT NULL DEFAULT '[]'::jsonb,
  field_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  retry_policy jsonb NOT NULL DEFAULT '{"enabled":true,"max_attempts":8,"backoff_seconds":30,"dead_letter":true}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_anaira_crm_integration_settings UNIQUE (connection_id, integration_code)
);

CREATE TABLE IF NOT EXISTS public.anaira_crm_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  connection_id uuid REFERENCES public.anaira_crm_connections(id) ON DELETE SET NULL,
  event_id text NOT NULL,
  event_type text NOT NULL,
  business_id uuid,
  entity_id text,
  payload_version text NOT NULL DEFAULT '1.0',
  idempotency_key text,
  source text NOT NULL DEFAULT 'crm',
  destination text NOT NULL DEFAULT 'restaurant_saas',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received','processing','processed','failed','dead_letter')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz,
  last_error text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_anaira_crm_inbound_event UNIQUE (restaurant_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_anaira_crm_webhook_due
  ON public.anaira_crm_webhook_events (status, next_attempt_at, received_at);

CREATE INDEX IF NOT EXISTS idx_anaira_crm_webhook_restaurant
  ON public.anaira_crm_webhook_events (restaurant_id, received_at DESC);

CREATE TABLE IF NOT EXISTS public.anaira_crm_integration_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  connection_id uuid REFERENCES public.anaira_crm_connections(id) ON DELETE SET NULL,
  action text NOT NULL,
  severity text NOT NULL DEFAULT 'info'
    CHECK (severity IN ('debug','info','warning','error','critical')),
  message text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_anaira_crm_integration_logs
  ON public.anaira_crm_integration_logs (restaurant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.anaira_crm_reconciliation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  connection_id uuid REFERENCES public.anaira_crm_connections(id) ON DELETE SET NULL,
  scope text NOT NULL DEFAULT 'customer_360',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','running','matched','mismatch','failed')),
  source_count integer NOT NULL DEFAULT 0,
  destination_count integer NOT NULL DEFAULT 0,
  mismatch_count integer NOT NULL DEFAULT 0,
  mismatches jsonb NOT NULL DEFAULT '[]'::jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  error text
);

CREATE INDEX IF NOT EXISTS idx_anaira_crm_reconciliation
  ON public.anaira_crm_reconciliation (restaurant_id, started_at DESC);

CREATE TABLE IF NOT EXISTS public.anaira_crm_field_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  connection_id uuid NOT NULL REFERENCES public.anaira_crm_connections(id) ON DELETE CASCADE,
  entity_type text NOT NULL,
  source_field text NOT NULL,
  destination_field text NOT NULL,
  transform text,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_anaira_crm_field_mapping UNIQUE (connection_id, entity_type, source_field, destination_field)
);

CREATE INDEX IF NOT EXISTS idx_anaira_crm_field_mappings
  ON public.anaira_crm_field_mappings (restaurant_id, connection_id, entity_type);

ALTER TABLE public.anaira_crm_integration_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.anaira_crm_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.anaira_crm_integration_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.anaira_crm_reconciliation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.anaira_crm_field_mappings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.anaira_crm_integration_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.anaira_crm_webhook_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.anaira_crm_integration_logs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.anaira_crm_reconciliation FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.anaira_crm_field_mappings FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.anaira_crm_integration_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.anaira_crm_webhook_events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.anaira_crm_integration_logs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.anaira_crm_reconciliation TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.anaira_crm_field_mappings TO service_role;

COMMENT ON TABLE public.anaira_crm_integration_settings IS 'Super Admin-managed per-restaurant CRM integration policy and capabilities.';
COMMENT ON TABLE public.anaira_crm_webhook_events IS 'Idempotent inbound CRM event inbox for Restaurant SaaS.';
COMMENT ON TABLE public.anaira_crm_integration_logs IS 'Auditable CRM bridge control-plane and delivery logs.';
COMMENT ON TABLE public.anaira_crm_reconciliation IS 'Customer 360 reconciliation run history and mismatch summary.';
COMMENT ON TABLE public.anaira_crm_field_mappings IS 'Versionable source-to-destination field mapping records for the CRM bridge.';

NOTIFY pgrst, 'reload schema';
COMMIT;
