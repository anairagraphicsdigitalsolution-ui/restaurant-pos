-- Inventory and purchasing RLS hardening.
-- Replace legacy tenant-only policies with tenant + feature + staff permission checks.
-- Super Admin retains platform-wide operational access.

DO $$
BEGIN
  IF to_regclass('public.inventory') IS NOT NULL THEN
    ALTER TABLE public.inventory ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS inventory_runtime_access ON public.inventory;
    DROP POLICY IF EXISTS "inventory access" ON public.inventory;
    CREATE POLICY inventory_runtime_access ON public.inventory
      FOR ALL TO authenticated
      USING (
        public.is_super_admin()
        OR (
          public.is_restaurant_member(restaurant_id)
          AND public.is_restaurant_feature_enabled(restaurant_id, 'inventory-advanced')
          AND (public.is_admin() OR public.has_staff_permission(auth.uid(), 'inventory'))
        )
      )
      WITH CHECK (
        public.is_super_admin()
        OR (
          public.is_restaurant_member(restaurant_id)
          AND public.is_restaurant_feature_enabled(restaurant_id, 'inventory-advanced')
          AND (public.is_admin() OR public.has_staff_permission(auth.uid(), 'inventory'))
        )
      );
  END IF;
END $$;

-- Direct table operations for inventory support records.
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS phase3_inventory_movements_restaurant ON public.inventory_movements;
DROP POLICY IF EXISTS "restaurant members inventory_movements" ON public.inventory_movements;
CREATE POLICY inventory_movements_runtime_access ON public.inventory_movements
FOR ALL TO authenticated
USING (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'inventory-advanced')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'inventory')))
)
WITH CHECK (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'inventory-advanced')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'inventory')))
);

ALTER TABLE public.inventory_batches ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS phase3_inventory_batches_restaurant ON public.inventory_batches;
DROP POLICY IF EXISTS "restaurant members inventory_batches" ON public.inventory_batches;
CREATE POLICY inventory_batches_runtime_access ON public.inventory_batches
FOR ALL TO authenticated
USING (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'inventory-advanced')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'inventory')))
)
WITH CHECK (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'inventory-advanced')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'inventory')))
);

ALTER TABLE public.inventory_transfers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS phase3_inventory_transfers_restaurant ON public.inventory_transfers;
DROP POLICY IF EXISTS "restaurant members inventory_transfers" ON public.inventory_transfers;
CREATE POLICY inventory_transfers_runtime_access ON public.inventory_transfers
FOR ALL TO authenticated
USING (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'inventory-advanced')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'inventory')))
)
WITH CHECK (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'inventory-advanced')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'inventory')))
);

ALTER TABLE public.inventory_wastage ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS phase3_inventory_wastage_restaurant ON public.inventory_wastage;
DROP POLICY IF EXISTS "restaurant members inventory_wastage" ON public.inventory_wastage;
CREATE POLICY inventory_wastage_runtime_access ON public.inventory_wastage
FOR ALL TO authenticated
USING (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'inventory-advanced')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'inventory')))
)
WITH CHECK (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'inventory-advanced')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'inventory')))
);

-- Purchase order and receiving parent tables.
ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS phase3_purchase_orders_restaurant ON public.purchase_orders;
DROP POLICY IF EXISTS "restaurant members purchase_orders" ON public.purchase_orders;
CREATE POLICY purchase_orders_runtime_access ON public.purchase_orders
FOR ALL TO authenticated
USING (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'purchasing')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'purchasing')))
)
WITH CHECK (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'purchasing')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'purchasing')))
);

ALTER TABLE public.goods_receipts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS phase3_goods_receipts_restaurant ON public.goods_receipts;
DROP POLICY IF EXISTS "restaurant members goods_receipts" ON public.goods_receipts;
CREATE POLICY goods_receipts_runtime_access ON public.goods_receipts
FOR ALL TO authenticated
USING (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'purchasing')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'purchasing')))
)
WITH CHECK (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'purchasing')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'purchasing')))
);

ALTER TABLE public.supplier_payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS phase3_supplier_payments_restaurant ON public.supplier_payments;
DROP POLICY IF EXISTS "restaurant members supplier_payments" ON public.supplier_payments;
CREATE POLICY supplier_payments_runtime_access ON public.supplier_payments
FOR ALL TO authenticated
USING (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'purchasing')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'purchasing')))
)
WITH CHECK (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'purchasing')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'purchasing')))
);

-- Child tables inherit access from their owning parent record.
ALTER TABLE public.purchase_order_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS phase3_purchase_order_items_restaurant ON public.purchase_order_items;
CREATE POLICY purchase_order_items_runtime_access ON public.purchase_order_items
FOR ALL TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.purchase_orders po
    WHERE po.id = purchase_order_items.purchase_order_id
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.purchase_orders po
    WHERE po.id = purchase_order_items.purchase_order_id
  )
);

ALTER TABLE public.goods_receipt_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS phase3_goods_receipt_items_restaurant ON public.goods_receipt_items;
CREATE POLICY goods_receipt_items_runtime_access ON public.goods_receipt_items
FOR ALL TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.goods_receipts gr
    WHERE gr.id = goods_receipt_items.goods_receipt_id
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.goods_receipts gr
    WHERE gr.id = goods_receipt_items.goods_receipt_id
  )
);

-- Ledger is read-only for authenticated clients and follows inventory access.
DROP POLICY IF EXISTS inventory_transactions_read_restaurant ON public.inventory_transactions;
CREATE POLICY inventory_transactions_read_restaurant
ON public.inventory_transactions FOR SELECT TO authenticated
USING (
  public.is_super_admin()
  OR (public.is_restaurant_member(restaurant_id)
      AND public.is_restaurant_feature_enabled(restaurant_id,'inventory-advanced')
      AND (public.is_admin() OR public.has_staff_permission(auth.uid(),'inventory')))
);
