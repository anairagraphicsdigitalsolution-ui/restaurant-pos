import fs from "node:fs"
import path from "node:path"

const root = process.cwd()
const required = file => {
  if (!fs.existsSync(path.join(root, file))) throw new Error(`missing ${file}`)
}

const migrationPath = "supabase/migrations/20270101180623_anaira_crm_bridge_schema_and_recovery.sql"
const controlPlaneMigration = "supabase/migrations/20270101180826_anaira_crm_control_plane_and_inbound_webhooks.sql"
const privilegeMigration = "supabase/migrations/20270101181028_anaira_crm_table_privilege_hardening.sql"
const files = [
  migrationPath,
  controlPlaneMigration,
  privilegeMigration,
  "app/api/integrations/anaira-crm/route.js",
  "app/api/integrations/anaira-crm/bridge/route.js",
  "app/api/integrations/anaira-crm/health/route.js",
  "app/api/integrations/anaira-crm/retry/route.js",
  "app/api/integrations/anaira-crm/webhook/route.js",
  "app/api/super-admin/integrations/anaira-crm/route.js",
  "app/super-admin/integrations/anaira-crm/page.js",
  "components/Sidebar.tsx",
]
for (const file of files) required(file)

const migration = fs.readFileSync(path.join(root, migrationPath), "utf8")
for (const token of [
  "anaira_crm_connections",
  "anaira_crm_event_contracts",
  "idempotency_key",
  "dead_letter",
  "processing_started_at",
  "updated_at",
  "ENABLE ROW LEVEL SECURITY",
  "create_anaira_crm_marketplace_order",
  "pg_advisory_xact_lock",
  "GRANT EXECUTE ON FUNCTION public.create_anaira_crm_marketplace_order",
]) {
  if (!migration.toLowerCase().includes(token.toLowerCase())) throw new Error(`migration missing token: ${token}`)
}

const controlPlane = fs.readFileSync(path.join(root, controlPlaneMigration), "utf8")
for (const token of [
  "anaira_crm_integration_settings", "anaira_crm_webhook_events",
  "anaira_crm_integration_logs", "anaira_crm_reconciliation",
  "anaira_crm_field_mappings", "ENABLE ROW LEVEL SECURITY",
  "last_health_check_at", "max_retry_attempts",
]) {
  if (!controlPlane.toLowerCase().includes(token.toLowerCase())) throw new Error(`control-plane migration missing token: ${token}`)
}

const privilegeSql = fs.readFileSync(path.join(root, privilegeMigration), "utf8")
for (const table of ["anaira_crm_connections", "anaira_crm_event_contracts", "anaira_crm_webhook_events"]) {
  if (!privilegeSql.includes(`REVOKE ALL ON TABLE public.${table} FROM PUBLIC, anon, authenticated`)) throw new Error(`CRM table privilege hardening missing ${table}`)
}

const bridge = fs.readFileSync(path.join(root, "app/api/integrations/anaira-crm/bridge/route.js"), "utf8")
for (const token of [
  "create_anaira_crm_marketplace_order",
  "client_request_id",
  "anaira_crm_event_contracts",
  "event_id",
  "idempotency_key",
  'status: "processing"',
  'status: "sent"',
  'status: "failed"',
  "customerSyncEnabled",
  "customers: customers.data || []",
  "customer_sync_enabled: customerSyncEnabled",
  "connection.event_enabled === false",
  "connection.event_allowlist",
]) {
  if (!bridge.includes(token)) throw new Error(`bridge missing token: ${token}`)
}

const retry = fs.readFileSync(path.join(root, "app/api/integrations/anaira-crm/retry/route.js"), "utf8")
for (const token of [
  "next_retry_at",
  "Math.pow(2",
  "dead_letter",
  "recover_dead_letter",
  "staleCutoff",
  '.lte("updated_at", staleCutoff)',
  "processing_started_at",
  "connection.event_enabled === false",
  "connection.event_allowlist",
  "/api/integrations/restaurant/events",
]) {
  if (!retry.includes(token)) throw new Error(`retry missing token: ${token}`)
}

const webhook = fs.readFileSync(path.join(root, "app/api/integrations/anaira-crm/webhook/route.js"), "utf8")
for (const token of ["x-anaira-restaurant-key", "anaira_crm_webhook_events", "customer.updated", "loyalty.updated", "duplicate", "tenant mismatch"]) {
  if (!webhook.toLowerCase().includes(token.toLowerCase())) throw new Error(`inbound webhook missing token: ${token}`)
}

const adminApi = fs.readFileSync(path.join(root, "app/api/super-admin/integrations/anaira-crm/route.js"), "utf8")
for (const token of ["/api/integrations/restaurant/health", "/api/integrations/restaurant/reconcile", "tenantId: restaurantId", "anaira_crm_integration_logs", "anaira_crm_reconciliation", "Super Admin access required", "restaurant_api_key_hash"]) {
  if (!adminApi.includes(token)) throw new Error(`Super Admin CRM Hub API missing token: ${token}`)
}
const page = fs.readFileSync(path.join(root, "app/super-admin/integrations/anaira-crm/page.js"), "utf8")
if (!page.includes("Retry Pending Events")) throw new Error("CRM Hub is missing the manual retry action")
const sidebar = fs.readFileSync(path.join(root, "components/Sidebar.tsx"), "utf8")
if (!sidebar.includes("/super-admin/integrations/anaira-crm")) throw new Error("CRM Integration Hub is missing from Super Admin navigation")

const health = fs.readFileSync(path.join(root, "app/api/integrations/anaira-crm/health/route.js"), "utf8")
if (!health.includes('["admin", "super_admin"]')) throw new Error("CRM health endpoint is missing admin authorization")

console.log("P6 Restaurant Integration Hub static checks PASS")
