# Anaira POS — Cloud-only performance and Supabase audit (27 Nov 2026)

## Confirmed bottlenecks and fixes in this source pass

1. **Local/cloud routing was not fully locked.** `runtimeSupabase.js` honored legacy local-primary environment variables; Android offline queries could divert to SQLite; `localDbEnabled()` could activate Docker-backed routes. The source now always resolves to Cloud and local DB access returns disabled.
2. **Legacy sync API endpoints remained executable.** Local push/pull and mobile sync endpoints now return HTTP 410 with a cloud-only explanation.
3. **Legacy worker could be re-enabled with an environment variable.** `scripts/sync-worker.mjs` is now a hard no-op; legacy Windows launch/install scripts and local Supabase startup scripts are no-ops or remove old tasks.
4. **Local status poller still contained 15-second sync polling and online-event push/pull.** It is now a no-op.
5. **Service Worker cleanup unregistered every worker.** Removed from the global runtime gate; the component itself is a no-op. Existing cache/service-worker behavior is preserved.
6. **High-impact database write amplification risk:** `99999999999999_anaira_bidirectional_sync.sql` originally created `AFTER INSERT OR UPDATE OR DELETE` row triggers named `anaira_sync_capture` across every public base table with a primary key. If this migration was applied to Cloud, every business write also inserted a row into `anaira_sync_events`. The migration file is now retired/no-op for fresh deployments. A separate manual SQL cleanup script drops only those triggers on an already-migrated Cloud project.
7. **Order page bootstrap:** removed duplicate `getSession()` + `profiles` lookup by reusing the already-authenticated restaurant ID from `AuthProvider`. Slug-based restaurant lookup is reused instead of fetching the same restaurant again.
8. **Order page loading:** operations-hub plugin check, restaurant metadata and core menu/table/room/floor/zone/offer queries now start concurrently. Modifier queries start after the plugin gate resolves.
9. **Kitchen API:** removed the duplicate `profiles` query because `requireApiUser()` already resolves `restaurant_id` and attaches it to the user. Existing bounded live/recent history queries and Map-based order-item grouping are retained.
10. **Realtime / Calling retry storms:** fixed short fixed-interval retries are now exponential with a 60-second cap.

## Static source measurements

- SQL migration files: 200
- Duplicate migration version prefixes: 8
- `select("*")` occurrences in app source (not all are necessarily harmful): 201
- `setInterval(` occurrences in app/components source (requires page-specific relevance review): 17

Duplicate versions found:
- `20260917120000`: `20260917120000_health_audit_hardening.sql`, `20260917120000_production_security_and_rls_hardening.sql`
- `20260917153000`: `20260917153000_qr_bill_payment_command_center.sql`, `20260917153000_qr_realtime_broadcast_optimization.sql`
- `20260920010000`: `20260920010000_p0_production_certification_suite.sql`, `20260920010000_p1_7_marketing_automation.sql`
- `20260917130000`: `20260917130000_payment_gateway_rls_access.sql`, `20260917130000_transaction_security_runtime_hardening.sql`
- `20260919`: `20260919_phase7_enterprise_multoutlet.sql`, `20260919_p04_aggregator_engine.sql`
- `20260910010000`: `20260910010000_cloud_print_bridge.sql`, `20260910010000_cloud_delivery_slip_auto_print.sql`
- `20260927`: `20260927_anaira_crm_integration_hub.sql`, `20260927_phase92_full_crm_integration_hub.sql`
- `20260920003500`: `20260920003500_p0_h1c_aggregator_certification.sql`, `20260920003500_p0_h1b_aggregator_reliability.sql`

Historical migration filenames were not renumbered because Supabase remote migration history may already contain those versions. Renaming applied migrations without comparing `supabase_migrations.schema_migrations` can create migration drift or cause skipped migrations.

## Supabase trigger cleanup

Run `supabase/manual/cloud_only_disable_sync_capture_triggers.sql` on the correct Cloud project only after confirming no local sync consumer remains. It drops only `anaira_sync_capture` triggers; it does not delete tables, sync history, customer records, orders, inventory, policies or functions. The script has **not** been run.

## Verification

- Node syntax checks: PASS for changed JS/API modules.
- TypeScript transpile syntax checks: PASS for changed JSX/TSX modules.
- Cloud-only static contract checks: run `node scripts/audit-cloud-only-runtime.mjs`.
- ZIP integrity: verified after packaging.
- No live database migration was applied.

## Not verified (requires the correct live Supabase project and full project manifest)

- Supabase Security / Performance / Health Advisor output.
- Remote migration history and whether the sync capture triggers currently exist.
- `pg_stat_statements`, slow query plans, missing/unused indexes, connection pool pressure, RLS advisor warnings and actual API latency.
- Production Next.js build and Electron/Android package build: this upload has no `package.json`, lockfile or Next.js configuration.

Do not claim the live Supabase warnings are cleared until those checks are run against the correct project.
