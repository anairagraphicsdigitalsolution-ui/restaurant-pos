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

CREATE OR REPLACE FUNCTION public.create_anaira_crm_marketplace_order(
  p_slug text,
  p_restaurant_id uuid,
  p_client_request_id text,
  p_items jsonb,
  p_overall_note text DEFAULT NULL,
  p_offer_id text DEFAULT NULL,
  p_customer_name text DEFAULT NULL,
  p_customer_phone text DEFAULT NULL,
  p_delivery_address text DEFAULT NULL,
  p_order_mode text DEFAULT 'delivery'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_existing public.orders%rowtype;
  v_order public.orders%rowtype;
  v_result jsonb;
  v_order_id uuid;
  v_order_mode text := lower(coalesce(nullif(trim(p_order_mode), ''), 'delivery'));
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required';
  END IF;
  IF p_restaurant_id IS NULL
     OR p_client_request_id IS NULL
     OR length(trim(p_client_request_id)) < 1
     OR length(trim(p_client_request_id)) > 180 THEN
    RAISE EXCEPTION 'A valid CRM idempotency key is required';
  END IF;
  IF v_order_mode NOT IN ('delivery', 'pickup', 'dine_in') THEN
    v_order_mode := 'delivery';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_restaurant_id::text || ':' || trim(p_client_request_id), 0)
  );

  SELECT *
    INTO v_existing
    FROM public.orders
   WHERE restaurant_id = p_restaurant_id
     AND client_request_id = trim(p_client_request_id)
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.source_type <> 'website'
       OR v_existing.source_id <> p_restaurant_id::text THEN
      RAISE EXCEPTION 'CRM idempotency key is already used by another order source';
    END IF;
    RETURN jsonb_build_object(
      'success', true,
      'duplicate', true,
      'order_id', v_existing.id,
      'restaurant_id', v_existing.restaurant_id,
      'subtotal', v_existing.subtotal,
      'total_amount', v_existing.total_amount,
      'order', to_jsonb(v_existing)
    );
  END IF;

  v_result := public.create_public_website_order(
    p_slug,
    'website',
    p_restaurant_id,
    p_items,
    p_overall_note,
    p_offer_id
  );
  v_order_id := NULLIF(v_result->>'order_id', '')::uuid;
  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'Website order creation did not return an order id';
  END IF;

  UPDATE public.orders
     SET customer_name = NULLIF(left(coalesce(p_customer_name, ''), 160), ''),
         customer_phone = NULLIF(left(coalesce(p_customer_phone, ''), 40), ''),
         delivery_address = NULLIF(left(coalesce(p_delivery_address, ''), 1000), ''),
         order_mode = v_order_mode,
         source_label = 'Anaira CRM Marketplace',
         client_request_id = trim(p_client_request_id),
         updated_at = now()
   WHERE id = v_order_id
     AND restaurant_id = p_restaurant_id
  RETURNING * INTO v_order;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Created order could not be bound to its CRM request';
  END IF;

  RETURN v_result || jsonb_build_object(
    'duplicate', false,
    'order', to_jsonb(v_order)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_anaira_crm_marketplace_order(text, uuid, text, jsonb, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_anaira_crm_marketplace_order(text, uuid, text, jsonb, text, text, text, text, text, text) TO service_role;

COMMENT ON TABLE public.anaira_crm_event_contracts
  IS 'CRM outbound event outbox with idempotency, retry, and dead-letter lifecycle; service-role access only.';

NOTIFY pgrst, 'reload schema';

COMMIT;
