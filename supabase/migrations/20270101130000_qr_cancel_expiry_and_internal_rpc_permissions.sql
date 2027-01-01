-- QR cancellation token lifecycle and server-only RPC permissions.
-- Keep the public QR cancellation RPC callable by anon; all internal trigger,
-- KDS, aggregator, inventory and enterprise RPCs are server-role only.

BEGIN;

CREATE OR REPLACE FUNCTION public.cancel_public_qr_order(
  p_session_token text,
  p_order_id uuid,
  p_reason text DEFAULT 'Cancelled by customer'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_session public.qr_guest_sessions%rowtype;
  v_order public.orders%rowtype;
  v_reason text := left(coalesce(nullif(trim(p_reason), ''), 'Cancelled by customer'), 500);
BEGIN
  IF p_session_token IS NULL
     OR length(trim(p_session_token)) < 20
     OR length(trim(p_session_token)) > 180
     OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'Invalid cancellation request';
  END IF;

  SELECT *
    INTO v_session
    FROM public.qr_guest_sessions
   WHERE token_hash = encode(digest(trim(p_session_token), 'sha256'), 'hex')
     AND expires_at > now()
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR session expired or already used. Please scan the QR again.';
  END IF;

  SELECT *
    INTO v_order
    FROM public.orders
   WHERE id = p_order_id
     AND restaurant_id = v_session.restaurant_id
     AND qr_session_id = v_session.id
     AND source_type = v_session.source_type
     AND source_id = v_session.source_id::text
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order does not belong to this QR session';
  END IF;

  IF lower(coalesce(v_order.payment_status, '')) = 'paid'
     OR lower(coalesce(v_order.status, '')) IN ('paid', 'completed', 'settled') THEN
    RAISE EXCEPTION 'Paid orders cannot be cancelled';
  END IF;

  IF lower(coalesce(v_order.status, '')) IN ('cancelled', 'canceled', 'void', 'voided', 'refunded') THEN
    UPDATE public.qr_guest_sessions
       SET expires_at = now(), last_seen_at = now()
     WHERE id = v_session.id;
    RETURN jsonb_build_object(
      'success', true,
      'already_cancelled', true,
      'order_id', v_order.id,
      'order_number', v_order.order_number,
      'status', v_order.status
    );
  END IF;

  UPDATE public.orders
     SET status = 'cancelled',
         cancelled_at = now(),
         cancellation_reason = v_reason,
         updated_at = now()
   WHERE id = v_order.id
     AND restaurant_id = v_session.restaurant_id;

  INSERT INTO public.order_status_history(restaurant_id, order_id, status, source, note, changed_by)
  VALUES (v_order.restaurant_id, v_order.id, 'cancelled', 'qr', v_reason, NULL);

  UPDATE public.qr_guest_sessions
     SET expires_at = now(), last_seen_at = now()
   WHERE id = v_session.id;

  INSERT INTO public.notifications(restaurant_id, type, title, message, action_url)
  VALUES (
    v_order.restaurant_id,
    'order',
    'QR order cancelled',
    format('Order #%s was cancelled by the customer.', coalesce(v_order.order_number::text, left(v_order.id::text, 8))),
    '/kitchen'
  );

  RETURN jsonb_build_object(
    'success', true,
    'already_cancelled', false,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'status', 'cancelled'
  );
END;
$function$;

-- This is the only public SECURITY DEFINER RPC in this group. Guests need it
-- to cancel their own order, but authenticated/public grants are not needed
-- for any internal trigger or service-worker RPC.
REVOKE ALL ON FUNCTION public.cancel_public_qr_order(text, uuid, text) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_public_qr_order(text, uuid, text) TO anon, service_role;

REVOKE ALL ON FUNCTION public.anaira_broadcast_restaurant_event() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.broadcast_qr_order_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_qr_service_notification() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.p0_4_process_aggregator_order(uuid, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p0_4_process_aggregator_order(uuid, uuid, text, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.p0_h1_queue_aggregator_action(uuid, text, text, text, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p0_h1_queue_aggregator_action(uuid, text, text, text, uuid, uuid, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.p0_h1_update_aggregator_order_status(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p0_h1_update_aggregator_order_status(uuid, uuid, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.p1_5_create_kds_tickets(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_5_create_kds_tickets(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.p1_5_update_kds_ticket(uuid, uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_5_update_kds_ticket(uuid, uuid, text, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.p1_5_update_kds_ticket(uuid, uuid, text, uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_5_update_kds_ticket(uuid, uuid, text, uuid, text, integer) TO service_role;

REVOKE ALL ON FUNCTION public.p1_3_consume_inventory(uuid, uuid, numeric, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_3_consume_inventory(uuid, uuid, numeric, text, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.p1_3_consume_cogs(uuid, uuid, uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_3_consume_cogs(uuid, uuid, uuid, numeric, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.p1_6_allocate_reservation_table(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_6_allocate_reservation_table(uuid, uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.p1_6_available_tables(uuid, timestamptz, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_6_available_tables(uuid, timestamptz, timestamptz, integer) TO service_role;

REVOKE ALL ON FUNCTION public.p1_6_build_forecast(uuid, date, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_6_build_forecast(uuid, date, integer) TO service_role;

REVOKE ALL ON FUNCTION public.p1_6_customer_history(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_6_customer_history(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.p1_6_set_reservation_status(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_6_set_reservation_status(uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.p1_6_table_turn_metrics(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_6_table_turn_metrics(uuid, timestamptz, timestamptz) TO service_role;

REVOKE ALL ON FUNCTION public.p1_8_complete_staff_movement(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_8_complete_staff_movement(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.p1_8_consolidated_reports(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_8_consolidated_reports(uuid, date, date) TO service_role;

REVOKE ALL ON FUNCTION public.p1_8_dispatch_transfer(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_8_dispatch_transfer(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.p1_8_group_accounting(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_8_group_accounting(uuid, date, date) TO service_role;

REVOKE ALL ON FUNCTION public.p1_8_inventory_dashboard(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_8_inventory_dashboard(uuid, date) TO service_role;

REVOKE ALL ON FUNCTION public.p1_8_receive_transfer(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p1_8_receive_transfer(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.phase3_record_wastage(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phase3_record_wastage(uuid, integer, text) TO service_role;

COMMIT;
