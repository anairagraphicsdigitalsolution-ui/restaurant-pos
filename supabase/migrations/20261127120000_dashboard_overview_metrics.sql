-- Anaira POS dashboard performance: aggregate today's metrics in PostgreSQL.
-- Additive migration: creates/replaces one read-only function; no business rows
-- are inserted, updated, deleted, or truncated.

CREATE OR REPLACE FUNCTION public.get_dashboard_overview_metrics(
  p_restaurant_id uuid,
  p_start timestamptz,
  p_end timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH valid_orders AS MATERIALIZED (
    SELECT
      o.id,
      LOWER(COALESCE(o.status, '')) AS status_key,
      COALESCE(o.total_amount, 0)::numeric AS total_amount,
      COALESCE(NULLIF(BTRIM(o.source_type), ''), NULLIF(BTRIM(o.source_label), ''), 'Other') AS order_source
    FROM public.orders o
    WHERE o.restaurant_id = p_restaurant_id
      AND o.created_at >= p_start
      AND o.created_at < p_end
      AND LOWER(COALESCE(o.status, '')) NOT IN ('cancelled','canceled','void','voided','refunded')
  ),
  order_types AS (
    SELECT
      order_source AS label,
      COUNT(*)::bigint AS orders,
      COALESCE(SUM(total_amount), 0)::numeric AS sales
    FROM valid_orders
    GROUP BY order_source
    ORDER BY COALESCE(SUM(total_amount), 0) DESC, order_source ASC
    LIMIT 4
  ),
  top_items AS (
    SELECT
      COALESCE(NULLIF(BTRIM(oi.item_name), ''), 'Unknown item') AS item_name,
      COALESCE(SUM(COALESCE(oi.quantity, 0)), 0)::numeric AS quantity,
      COALESCE(SUM(COALESCE(oi.line_total, COALESCE(oi.unit_price, 0) * COALESCE(oi.quantity, 0))), 0)::numeric AS sales_amount
    FROM public.order_items oi
    JOIN valid_orders vo ON vo.id = oi.order_id
    GROUP BY 1
    ORDER BY quantity DESC, sales_amount DESC, item_name ASC
    LIMIT 6
  )
  SELECT jsonb_build_object(
    'todayOrderCount', COUNT(*)::bigint,
    'todaySales', COALESCE(SUM(total_amount), 0)::numeric,
    'averageBill', CASE WHEN COUNT(*) > 0 THEN COALESCE(SUM(total_amount), 0)::numeric / COUNT(*) ELSE 0 END,
    'pendingOrders', COUNT(*) FILTER (WHERE status_key IN ('pending','new'))::bigint,
    'preparingOrders', COUNT(*) FILTER (WHERE status_key IN ('preparing','in_kitchen','in-kitchen'))::bigint,
    'readyOrders', COUNT(*) FILTER (WHERE status_key = 'ready')::bigint,
    'completedOrders', COUNT(*) FILTER (WHERE status_key IN ('done','completed','served','paid'))::bigint,
    'orderTypeBreakdown', COALESCE(
      (SELECT jsonb_agg(jsonb_build_object('label', label, 'orders', orders, 'sales', sales)) FROM order_types),
      '[]'::jsonb
    ),
    'topSelling', COALESCE(
      (SELECT jsonb_agg(jsonb_build_object('item_name', item_name, 'quantity', quantity, 'sales_amount', sales_amount)) FROM top_items),
      '[]'::jsonb
    )
  )
  FROM valid_orders;
$$;

REVOKE ALL ON FUNCTION public.get_dashboard_overview_metrics(uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_dashboard_overview_metrics(uuid,timestamptz,timestamptz) TO service_role;
