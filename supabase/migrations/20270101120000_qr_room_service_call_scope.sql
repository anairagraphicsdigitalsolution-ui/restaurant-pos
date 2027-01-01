-- Restore room-scoped QR waiter/bill requests.
-- The service-call notification trigger and public QR API already reference
-- NEW.room_id; older schema history created restaurant_service_calls without it.
-- This additive migration keeps existing table requests and call history intact.

BEGIN;

ALTER TABLE public.restaurant_service_calls
  ADD COLUMN IF NOT EXISTS room_id uuid REFERENCES public.rooms(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_restaurant_service_calls_restaurant_room_open
  ON public.restaurant_service_calls (restaurant_id, room_id, call_type, status, created_at DESC)
  WHERE room_id IS NOT NULL;

COMMENT ON COLUMN public.restaurant_service_calls.room_id
  IS 'Room source for QR waiter/bill requests; mutually exclusive with table_id at the application boundary.';

NOTIFY pgrst, 'reload schema';

COMMIT;
