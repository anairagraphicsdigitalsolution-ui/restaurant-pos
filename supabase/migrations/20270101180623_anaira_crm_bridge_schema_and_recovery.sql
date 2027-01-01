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
    CHECK (status IN ('connected', 'disconnected', 'error', 'paused')),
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

CREATE INDEX IF NOT EXISTS idx_anaira_crm_events_dead_letter
  ON public.anaira_crm_event_contracts (restaurant_id, created_at DESC)
  WHERE status = 'dead_letter';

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
  v_existing public.orders%ROWTYPE;
  v_created jsonb;
  v_order public.orders%ROWTYPE;
  v_order_id uuid;
  v_customer_id uuid;
  v_phone text := NULLIF(left(trim(coalesce(p_customer_phone, '')), 40), '');
  v_name text := NULLIF(left(trim(coalesce(p_customer_name, '')), 160), '');
  v_address text := NULLIF(left(trim(coalesce(p_delivery_address, '')), 1000), '');
  v_mode text := lower(trim(coalesce(nullif(p_order_mode, ''), 'delivery')));
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required';
  END IF;
  IF p_restaurant_id IS NULL
     OR p_slug IS NULL OR length(trim(p_slug)) < 1 OR length(trim(p_slug)) > 120
     OR p_client_request_id IS NULL
     OR length(trim(p_client_request_id)) < 8
     OR length(trim(p_client_request_id)) > 180 THEN
    RAISE EXCEPTION 'Restaurant, slug and a valid CRM idempotency key are required';
  END IF;
  IF jsonb_typeof(p_items) <> 'array'
     OR jsonb_array_length(p_items) < 1
     OR jsonb_array_length(p_items) > 50 THEN
    RAISE EXCEPTION 'Between 1 and 50 order items are required';
  END IF;
  IF v_mode NOT IN ('delivery', 'pickup', 'takeaway', 'dine_in') THEN
    RAISE EXCEPTION 'Invalid order mode';
  END IF;
  IF v_mode = 'pickup' THEN v_mode := 'takeaway'; END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_restaurant_id::text || ':' || trim(p_client_request_id), 0)
  );

  SELECT *
    INTO v_existing
    FROM public.orders
   WHERE restaurant_id = p_restaurant_id
     AND client_request_id = trim(p_client_request_id)
   LIMIT 1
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
      'status', v_existing.status,
      'order', to_jsonb(v_existing)
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.restaurants r
     WHERE r.id = p_restaurant_id
       AND r.slug = trim(p_slug)
       AND r.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Restaurant is not active or slug does not match';
  END IF;

  v_created := public.create_public_website_order(
    trim(p_slug), 'website', p_restaurant_id, p_items,
    left(coalesce(p_overall_note, ''), 1000), p_offer_id
  );
  v_order_id := NULLIF(v_created->>'order_id', '')::uuid;
  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'Website order creation did not return an order id';
  END IF;

  IF v_phone IS NOT NULL THEN
    INSERT INTO public.customers (
      restaurant_id, name, phone, updated_at, last_visit_at
    ) VALUES (
      p_restaurant_id, coalesce(v_name, v_phone), v_phone, now(), now()
    )
    ON CONFLICT (restaurant_id, phone) WHERE phone IS NOT NULL AND phone <> ''
    DO UPDATE SET
      name = CASE WHEN EXCLUDED.name <> '' THEN EXCLUDED.name ELSE public.customers.name END,
      updated_at = now(),
      last_visit_at = now()
    RETURNING id INTO v_customer_id;
  ELSIF v_name IS NOT NULL THEN
    INSERT INTO public.customers (restaurant_id, name, updated_at, last_visit_at)
    VALUES (p_restaurant_id, v_name, now(), now())
    RETURNING id INTO v_customer_id;
  END IF;

  UPDATE public.orders
     SET client_request_id = trim(p_client_request_id),
         customer_id = v_customer_id,
         customer_name = v_name,
         customer_phone = v_phone,
         delivery_address = v_address,
         order_mode = v_mode,
         customer_note = NULLIF(left(coalesce(p_overall_note, ''), 1000), ''),
         source_label = 'Anaira CRM Marketplace',
         updated_at = now()
   WHERE id = v_order_id
     AND restaurant_id = p_restaurant_id
  RETURNING * INTO v_order;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Created order could not be bound to its CRM request';
  END IF;

  RETURN v_created || jsonb_build_object(
    'success', true,
    'duplicate', false,
    'customer_id', v_customer_id,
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
