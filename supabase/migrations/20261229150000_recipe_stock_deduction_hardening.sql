-- Harden automatic recipe deduction: feature gates, order-level idempotency,
-- row locks, and no negative inventory. This function is called by the
-- existing terminal-order trigger; it does not change trigger wiring.

CREATE OR REPLACE FUNCTION public.apply_recipe_stock_deduction(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item record;
  v_recipe public.restaurant_recipes%ROWTYPE;
  v_recipe_item public.restaurant_recipe_items%ROWTYPE;
  v_inventory public.inventory%ROWTYPE;
  v_deduct integer;
  v_new_qty integer;
BEGIN
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- The legacy POS finalization RPC may already have consumed the mapped
  -- item_ingredients bridge. Never deduct the same sale a second time.
  IF COALESCE(v_order.inventory_consumed, false) THEN
    RETURN;
  END IF;

  -- Automatic deduction is opt-in and requires all supporting modules.
  IF NOT public.is_restaurant_feature_enabled(v_order.restaurant_id, 'inventory-advanced')
     OR NOT public.is_restaurant_feature_enabled(v_order.restaurant_id, 'recipe-bom')
     OR NOT public.is_restaurant_feature_enabled(v_order.restaurant_id, 'auto-stock-deduction') THEN
    RETURN;
  END IF;

  FOR v_item IN
    SELECT oi.item_id, oi.quantity
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id
  LOOP
    SELECT * INTO v_recipe
    FROM public.restaurant_recipes
    WHERE restaurant_id = v_order.restaurant_id
      AND menu_item_id = v_item.item_id
    LIMIT 1;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    FOR v_recipe_item IN
      SELECT *
      FROM public.restaurant_recipe_items
      WHERE recipe_id = v_recipe.id
    LOOP
      v_deduct := ROUND(
        COALESCE(v_recipe_item.quantity, 0)
        * COALESCE(v_item.quantity, 0)
        / GREATEST(COALESCE(v_recipe.yield_qty, 1), 1)
      )::integer;

      IF v_deduct <= 0 THEN
        CONTINUE;
      END IF;

      SELECT * INTO v_inventory
      FROM public.inventory
      WHERE id = v_recipe_item.inventory_id
        AND restaurant_id = v_order.restaurant_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Recipe ingredient inventory mapping is invalid';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM public.inventory_transactions
        WHERE restaurant_id = v_order.restaurant_id
          AND inventory_id = v_inventory.id
          AND reference_id = p_order_id
          AND transaction_type = 'recipe_sale'
      ) THEN
        CONTINUE;
      END IF;

      IF COALESCE(v_inventory.quantity, 0) < v_deduct THEN
        RAISE EXCEPTION 'Insufficient stock for recipe ingredient % (required %, available %)',
          COALESCE(v_inventory.name, 'inventory item'),
          v_deduct,
          COALESCE(v_inventory.quantity, 0);
      END IF;

      v_new_qty := COALESCE(v_inventory.quantity, 0) - v_deduct;

      UPDATE public.inventory
      SET quantity = v_new_qty
      WHERE id = v_inventory.id;

      INSERT INTO public.inventory_transactions(
        restaurant_id,
        inventory_id,
        transaction_type,
        quantity_delta,
        quantity_after,
        reference_id,
        reason,
        actor_id
      )
      VALUES(
        v_order.restaurant_id,
        v_inventory.id,
        'recipe_sale',
        -v_deduct,
        v_new_qty,
        p_order_id,
        'Automatic recipe stock deduction',
        NULL
      )
      ON CONFLICT DO NOTHING;
    END LOOP;
  END LOOP;

  UPDATE public.orders
  SET inventory_consumed = true
  WHERE id = p_order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_recipe_stock_deduction(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_recipe_stock_deduction(uuid)
  TO service_role;
