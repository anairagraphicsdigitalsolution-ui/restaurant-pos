import fs from "node:fs"

const checks = [
  ["Cloud runtime resolver", /export function isLocalSupabasePrimary\(\) \{\s*return false/.test(fs.readFileSync("lib/runtimeSupabase.js", "utf8")) && fs.readFileSync("lib/runtimeSupabase.js", "utf8").includes('mode: "cloud"')],
  ["Local database disabled", fs.readFileSync("lib/localDb.js", "utf8").includes("return false")],
  ["Android offline query diversion disabled", fs.readFileSync("lib/mobileSupabaseOffline.js", "utf8").includes("return false")],
  ["Legacy sync worker hard-disabled", fs.readFileSync("scripts/sync-worker.mjs", "utf8").startsWith("// Permanently disabled")],
  ["Local sync API blocked", fs.readFileSync("app/api/local/sync/route.js", "utf8").includes("status: 410")],
  ["Local push API blocked", fs.readFileSync("app/api/local/sync/push/route.js", "utf8").includes("status: 410")],
  ["Mobile sync APIs blocked", ["app/api/mobile/sync/route.js", "app/api/mobile/sync/pull/route.js", "app/api/mobile/sync/conflict/route.js"].every(p => fs.readFileSync(p, "utf8").includes("status: 410"))],
  ["Legacy trigger migration retired", fs.readFileSync("supabase/migrations/99999999999999_anaira_bidirectional_sync.sql", "utf8").includes("Intentionally no-op")],
  ["Realtime retry backoff", fs.readFileSync("components/RealtimeNotificationProvider.tsx", "utf8").includes("2 ** retryAttempt")],
  ["KDS avoids duplicate profile query", !fs.readFileSync("app/api/kitchen/orders/route.js", "utf8").includes('.from("profiles")')],
]
let failed = 0
for (const [name, ok] of checks) { console.log(`${ok ? "PASS" : "FAIL"} ${name}`); if (!ok) failed++ }
console.log(`Cloud-only checks: ${checks.length - failed}/${checks.length} passed`)
if (failed) process.exitCode = 1
