-- P6 CRM bridge: create the missing connection and event-outbox tables.
-- These tables contain API credentials and customer event payloads. Access is
-- server-only through the service role; do not add anon/authenticated policies.

BEGIN;

CREATE TABLE IF NOT EXISTS public.anaira_crm_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL UNIQUE REFERENCES public.restaurants(id) ON DELETE CASCADE,
  crm_base_url text,
  crm_api_key text,
  restaurant_api_key_hash text,
  restaurant_api_key_last4 text,
  status text NOT NULL DEFAULT 'disconnected'
    CHECK (status IN ('connected', 'disconnected', 'error')),
  capabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_sync_at timestamptz,
  last_error text,
  connection_version bigint NOT NULL DEFAULT 1,
  last_event_at timestamptz,
  last_event_status text,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_anaira_crm_connections_api_key_hash
  ON public.anaira_crm_connections (restaurant_api_key_hash)
  WHERE restaurant_api_key_hash IS NOT NULL;

ALTER TABLE public.anaira_crm_connections ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.anaira_crm_connections
  IS 'Encrypted Anaira CRM connection credentials; service-role access only.';

CREATE TABLE IF NOT EXISTS public.anaira_crm_event_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  event_id text NOT NULL,
  event_type text NOT NULL,
  payload_version text NOT NULL DEFAULT '1.0',
  idempotency_key text NOT NULL,
  source text NOT NULL,
  destination text NOT NULL,
  entity_id text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'dead_letter')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_retry_at timestamptz,
  processing_started_at timestamptz,
  last_attempt_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  CONSTRAINT uq_anaira_crm_event_contracts_restaurant_event
    UNIQUE (restaurant_id, event_id),
  CONSTRAINT uq_anaira_crm_event_contracts_restaurant_idempotency
    UNIQUE (restaurant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_anaira_crm_events_due
  ON public.anaira_crm_event_contracts (restaurant_id, status, next_retry_at, created_at);

CREATE INDEX IF NOT EXISTS idx_anaira_crm_events_stale_processing
  ON public.anaira_crm_event_contracts (restaurant_id, updated_at)
  WHERE status = 'processing';

ALTER TABLE public.anaira_crm_event_contracts ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.anaira_crm_event_contracts
  IS 'CRM outbound event outbox with idempotency, retry, and dead-letter lifecycle; service-role access only.';

NOTIFY pgrst, 'reload schema';

COMMIT;
