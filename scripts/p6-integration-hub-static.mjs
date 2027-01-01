import fs from "node:fs"
import path from "node:path"

const root = process.cwd()
const required = file => {
  if (!fs.existsSync(path.join(root, file))) throw new Error(`missing ${file}`)
}

const migrationPath = "supabase/migrations/20270101140000_anaira_crm_bridge_schema_and_recovery.sql"
const files = [
  migrationPath,
  "app/api/integrations/anaira-crm/route.js",
  "app/api/integrations/anaira-crm/bridge/route.js",
  "app/api/integrations/anaira-crm/health/route.js",
  "app/api/integrations/anaira-crm/retry/route.js",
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
  "/api/integrations/restaurant/events",
]) {
  if (!retry.includes(token)) throw new Error(`retry missing token: ${token}`)
}

const health = fs.readFileSync(path.join(root, "app/api/integrations/anaira-crm/health/route.js"), "utf8")
if (!health.includes('["admin", "super_admin"]')) throw new Error("CRM health endpoint is missing admin authorization")

console.log("P6 Restaurant Integration Hub static checks PASS")
