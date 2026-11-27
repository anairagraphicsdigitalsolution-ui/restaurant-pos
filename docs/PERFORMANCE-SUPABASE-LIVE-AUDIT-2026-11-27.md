# Anaira POS — Cloud-only and live Supabase performance audit

Audit date: 2026-11-27
Source archive: `anaira_pos_cloud_only_performance_fixed.zip`

## Correct Supabase connection identified

The source archive's `supabase/data-backup.sql` references project ref `vgzwzvmuylsoqjkqfcnw`. The connected Supabase plugin account **Mine Own** contains the matching project **Anaira Graphics Saas**, region `ap-southeast-1` (Singapore), status `ACTIVE_HEALTHY`. This is the project audited. Do not switch to the other connected projects merely because they are in a different region; they have different project refs and names.

## Live database checks (read-only)

- Remote migration history contains both `99999999999998` and `99999999999999`.
- `anaira_sync_capture` active triggers: **0**.
- `anaira_sync_events` / `anaira_sync_state` live tables: **0**.
- Historical backup tables `anaira_sync_events_disabled_backup` and `anaira_sync_state_disabled_backup` remain; preserve them.
- Public base tables: 316.
- Public tables with RLS disabled: **0**.
- Health advisor: **0 findings**.

Therefore the previous concern about active bidirectional sync capture was not present in this live project at audit time. Do not run a trigger-drop script against this project.

## Live Supabase advisor findings

Performance advisor returned 962 findings across five categories:

| Finding | Count | Meaning / action |
|---|---:|---|
| Unindexed foreign keys | 158 | Add indexes selectively after checking table size and query usage; prioritize hot paths. |
| Auth RLS init-plan | 105 | Review policies and wrap stable auth calls in scalar subqueries where semantics remain identical. |
| Unused indexes | 522 | Do not bulk-drop; usage statistics can reset and indexes may serve rare critical workflows. |
| Multiple permissive policies | 163 | Review role/command/predicate overlap; avoid deleting policies blindly. |
| Duplicate indexes | 14 | Confirm exact duplicate definitions and constraints before removing any. |

Security advisor returned 102 findings:

- 16 `SECURITY DEFINER` functions executable by `anon`.
- 85 `SECURITY DEFINER` functions executable by `authenticated`.
- 1 leaked-password protection warning.

Many QR ordering functions may intentionally support anonymous public workflows. Do not revoke all grants in bulk; inspect each function body, tenant/session validation and call sites first. Enable leaked-password protection in Supabase Auth dashboard after verifying sign-in compatibility.

## Query telemetry observed in `pg_stat_statements`

| Query / operation | Calls | Mean server execution |
|---|---:|---:|
| `get_dashboard_top_items` PostgREST RPC | 11 | 833.25 ms |
| `get_restaurant_plan` PostgREST RPC | 45 | 347.57 ms |
| unread notifications exact-count query | 55 | 231.62 ms |
| `restaurant_plugins` lookup | 28 | 164.36 ms |

Representative `EXPLAIN ANALYZE` checks returned approximately 39 ms for `get_dashboard_top_items` and 34 ms for `get_restaurant_plan` on the currently sampled small data set. This difference suggests the aggregate telemetry includes request/plan/connection effects or different parameter/data conditions; it is not safe to assume the function body alone explains the reported mean. Existing hot-path indexes were confirmed on `orders(restaurant_id, created_at DESC)`, `order_items(order_id)`, `notifications(restaurant_id, created_at DESC) WHERE read_at IS NULL`, and `restaurant_subscriptions(restaurant_id, updated_at DESC, created_at DESC)`.

## Important architecture finding: database region

The matching POS database is in Singapore (`ap-southeast-1`), while the operator is in India. Cross-region round trips can add latency to every Supabase request. Supabase does not move an existing project between regions in-place. For consistently lower India latency, plan a separate Mumbai (`ap-south-1`) project and a controlled migration/cutover with backup, validation, DNS/env switch and rollback. Do not repoint this app to another existing project without a verified data migration.

## Source changes in this archive

- `Sidebar.tsx`: shell cache TTL increased from 15 seconds to 120 seconds. Existing `anaira:plugins-updated` event still forces refresh, so plugin-control changes remain responsive.
- Notification count cache key corrected to use the same versioned key as the sidebar cache.
- `LocalServerStatus.jsx` remains disabled (no local health polling).
- `CloudOnlyCleanup.jsx` remains a no-op (does not unregister service workers at every startup).
- `lib/localSync.js` and `lib/mobileSyncEngine.js` now fail closed / return disabled status.
- Main and mirrored local sync endpoints return HTTP 410.
- Local terminal status now advertises `offlineEnabled: false`.
- Service worker retains static-shell/asset caching only; API responses are network-only (no cached authenticated tenant data or synthetic offline responses), and no background sync event handler is present.
- Sync trigger SQL file is now read-only verification, because the live project has no active sync-capture triggers.

## Build and deployment limitations

This source ZIP does not contain `package.json`, a package lockfile, or Next.js config. A production install/build and end-to-end browser benchmark cannot be run from this archive. No live schema change, migration, index creation/drop, RLS policy edit, grant change, or customer-data mutation was performed.

## Recommended next production steps

1. Obtain the complete repository including `package.json`, lockfile and Next.js config; run production build and route-level timing tests.
2. Optimize dashboard RPC using actual tenant/time-window plans and test with representative production-sized data.
3. Review RLS init-plan and permissive-policy findings in batches, with policy behavior tests.
4. Review the 16 anonymous-executable `SECURITY DEFINER` functions individually, preserving intentional public QR flows.
5. Plan Mumbai-region migration if India latency is the main user-facing bottleneck.
