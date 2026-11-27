# Anaira POS — Performance Fixes (2026-11-27)

## Scope

This release applies source-level optimizations to the supplied cloud-only ZIP. Customer Display remains optional and is not treated as an active device in the performance analysis. No live Supabase schema, data, policy, or index was changed during this work.

## Source changes

1. **Tenant runtime request de-duplication**
   - Added `lib/tenantRuntimeCache.ts` with short-lived, tenant-scoped in-memory caching and in-flight request de-duplication.
   - AuthProvider and Sidebar now share the same `get_restaurant_plan` request (15-second TTL).
   - AuthProvider, Sidebar, ThemeProvider, CallingRuntimeProvider, and OrderNotificationListener share one `restaurant_plugins` list request (15-second TTL).
   - Cache invalidation is wired to the existing `anaira:plugins-updated` event.
   - Errors are not cached; a failed request remains retryable.
   - Cache keys are restaurant-scoped; staff permissions are not cached by this helper.

2. **Notification count**
   - Sidebar and AppUtilities now share one unread-notification COUNT request (10-second TTL / in-flight de-duplication).
   - Sidebar publishes count changes to the header through `anaira:unread-count`.
   - AppUtilities no longer independently increments a second count for the same notification event.

3. **Calling / payment runtime**
   - Runtime first checks the shared plugin list.
   - If both `calling-device` and `payment-accounts` are disabled, it skips calling settings, payment-account settings, and smart-notification settings reads entirely.
   - When enabled, it loads only the settings needed by enabled features.
   - Smart-notification settings share the same cache with OrderNotificationListener.

4. **Theme loading**
   - ThemeProvider reuses the shared restaurant plugin list rather than issuing a separate `restaurant_plugins` query.
   - Theme and theme-settings reads are tenant-scoped and briefly cached.

5. **Dashboard aggregate**
   - Added migration `supabase/migrations/20261127120000_dashboard_overview_metrics.sql`.
   - The new read-only `get_dashboard_overview_metrics` function aggregates full-day sales, counts, status totals, order-source breakdown, and top-selling items inside PostgreSQL in one RPC.
   - Dashboard API now fetches only the latest seven orders for the activity list and uses the aggregate RPC for full-day totals and top-selling items, replacing two RPC calls with one on migrated deployments.
   - A compatibility fallback retains the previous full-order calculation until the migration is applied.
   - Dashboard UI now consumes the server summary instead of incorrectly recomputing full-day totals from the seven-row activity list.
   - Dashboard API retry behavior now retries transient 429/5xx/network failures, not deterministic 4xx responses.

## Migration notes

The SQL migration is included in this ZIP but **has not been applied** to the live Supabase project. Until it is applied, the dashboard API uses its compatibility fallback and still fetches all today's order rows for exact metrics. Once applied, the database aggregate path becomes active and the API only fetches seven order rows for the activity list.

The migration is additive and read-only with respect to business data. It creates/replaces one SQL function, revokes public execution, and grants execution only to `service_role`. It does not modify existing rows, indexes, RLS policies, or existing functions.

## Verification

- ZIP integrity: PASS.
- Package / package-lock root dependency declarations: PASS.
- P0 static foundation: 11/11 PASS.
- Phase 1 reliability static checks: PASS.
- P6 integration static checks: 12/12 PASS.
- Modified TS/TSX files transpile syntax: 7/7 PASS using the globally available TypeScript transpiler.
- Modified JavaScript route and dashboard page syntax: PASS (`node --check`).
- SQL aggregate query shape (including top-selling aggregation): executed as a read-only SELECT against the connected Supabase project; syntax accepted. This did not create or apply the function.

## Not certified yet

- Production Next.js build, full TypeScript typecheck, and ESLint: blocked because project dependencies are not installed in this environment. `npm ci` was attempted but registry DNS requests failed with `EAI_AGAIN` and npm exited with `Exit handler never called`. The global TypeScript check reports missing `react` / Next.js declarations because `node_modules` is absent; this is not a clean typecheck.
- Browser network waterfall / real user timing: not captured in this environment.
- Live dashboard RPC path: pending migration application.
- Full POS, KDS, notification, payment, printer, Android, Electron, and hardware E2E: pending a deployed test environment and required devices.

## Expected effect (not a measured benchmark)

The startup shell should issue fewer duplicate reads: plan lookup, restaurant plugin list, and unread count are shared across components; disabled calling/payment features no longer load their settings. Dashboard order metrics can be computed without transferring the full day's order rows after the included migration is applied. Actual speed improvement must be confirmed with browser network traces and a clean production build after deployment.
