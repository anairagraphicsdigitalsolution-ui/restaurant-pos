import { NextResponse } from "next/server"
import crypto from "node:crypto"
import net from "node:net"
import { supabaseCloudAdmin, supabaseCloudAuth } from "@/lib/supabaseCloudServer"
import { seal, open } from "@/lib/integrationSecrets"

export const runtime = "nodejs"

const DEFAULT_CAPS = {
  customer: true, customer360: true, loyalty: true, reviews: true,
  marketing: true, segmentation: true, vip: true, automation: true,
}
const DEFAULT_EVENTS = [
  "customer.created", "customer.updated", "loyalty.updated", "review.created",
  "complaint.created", "crm.campaign.updated", "order.created", "order.updated",
  "order.status_changed", "payment.succeeded", "payment.failed", "payment.refunded",
  "delivery.status_changed", "reservation.created", "reservation.updated",
  "restaurant.updated", "menu.item.created", "menu.item.updated", "menu.item.deleted",
  "inventory.item.availability_changed",
]
const SAFE_CONNECTION_FIELDS = "id,restaurant_id,crm_base_url,status,enabled,sync_mode,retry_enabled,max_retry_attempts,retry_backoff_seconds,dead_letter_enabled,webhook_enabled,event_enabled,capabilities,event_allowlist,field_mapping,last_sync_at,last_error,last_health_check_at,last_health_status,last_reconciliation_at,last_reconciliation_status,last_event_at,last_event_status,connection_version,restaurant_api_key_last4,created_at,updated_at"

async function admin(request) {
  const header = request.headers.get("authorization") || ""
  if (!header.startsWith("Bearer ")) return { error: "Authentication required", status: 401 }
  const token = header.slice(7).trim()
  if (!token) return { error: "Authentication required", status: 401 }
  const { data: { user }, error } = await supabaseCloudAuth.auth.getUser(token)
  if (error || !user) return { error: "Invalid or expired session", status: 401 }
  const { data: profile, error: profileError } = await supabaseCloudAdmin
    .from("profiles").select("id,role").eq("id", user.id).maybeSingle()
  if (profileError) return { error: "Unable to verify Super Admin access", status: 500 }
  if (profile?.role !== "super_admin") return { error: "Super Admin access required", status: 403 }
  return { userId: user.id }
}

function cleanConnection(row) {
  if (!row) return null
  const output = {}
  for (const key of SAFE_CONNECTION_FIELDS.split(",")) output[key] = row[key] ?? null
  output.capabilities ||= DEFAULT_CAPS
  output.event_allowlist ||= DEFAULT_EVENTS
  output.field_mapping ||= {}
  return output
}

function validateBaseUrl(value) {
  let url
  try { url = new URL(String(value || "").trim()) } catch { throw new Error("Valid CRM Base URL is required") }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "")
  const localDev = process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "::1"].includes(host)
  let privateIp = false
  if (net.isIP(host) === 4) {
    const [a, b] = host.split(".").map(Number)
    privateIp = a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
  } else if (net.isIP(host) === 6) {
    privateIp = host === "::1" || host.startsWith("fc") || host.startsWith("fd") ||
      host.startsWith("fe8") || host.startsWith("fe9") || host.startsWith("fea") || host.startsWith("feb")
  }
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      host === "metadata.google.internal" || privateIp || url.username || url.password) {
    if (!(localDev && url.protocol === "http:")) throw new Error("CRM endpoint host is not allowed")
  }
  if (url.protocol !== "https:" && !(localDev && url.protocol === "http:")) throw new Error("CRM endpoint must use HTTPS")
  if (url.search || url.hash) throw new Error("CRM Base URL cannot contain query or fragment")
  return url.toString().replace(/\/+$/, "")
}

function cleanCapabilities(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {}
  return Object.fromEntries(Object.keys(DEFAULT_CAPS).map(key => [key, source[key] !== false]))
}

function cleanEvents(value) {
  if (!Array.isArray(value)) return DEFAULT_EVENTS
  return [...new Set(value.filter(x => typeof x === "string").map(x => x.trim())
    .filter(x => DEFAULT_EVENTS.includes(x)))].slice(0, 100)
}

function cleanMapping(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Field mapping must be a JSON object")
  if (JSON.stringify(value).length > 20000) throw new Error("Field mapping is too large")
  return value
}

async function logEvent(restaurantId, connectionId, actorUserId, action, severity, message, metadata = {}) {
  const { error } = await supabaseCloudAdmin.from("anaira_crm_integration_logs").insert({
    restaurant_id: restaurantId, connection_id: connectionId, actor_user_id: actorUserId,
    action, severity, message: String(message).slice(0, 1000), metadata,
  })
  if (error) console.error("CRM HUB LOG ERROR:", error)
}

async function retryOutbox(connection, actorUserId) {
  if (connection.retry_enabled === false) throw new Error("CRM retry is disabled in Integration Hub")
  const now = new Date()
  const nowIso = now.toISOString()
  const staleCutoff = new Date(now.getTime() - 5 * 60 * 1000).toISOString()
  const limit = 30
  const [dueResult, staleResult] = await Promise.all([
    supabaseCloudAdmin.from("anaira_crm_event_contracts")
      .select("id,event_id,idempotency_key,payload,status,attempts,updated_at")
      .eq("restaurant_id", connection.restaurant_id)
      .in("status", ["pending", "failed"])
      .or(`next_retry_at.is.null,next_retry_at.lte.${nowIso}`)
      .order("created_at", { ascending: true }).limit(limit),
    supabaseCloudAdmin.from("anaira_crm_event_contracts")
      .select("id,event_id,idempotency_key,payload,status,attempts,updated_at")
      .eq("restaurant_id", connection.restaurant_id)
      .eq("status", "processing")
      .lte("updated_at", staleCutoff)
      .order("updated_at", { ascending: true }).limit(limit),
  ])
  if (dueResult.error) throw dueResult.error
  if (staleResult.error) throw staleResult.error
  const map = new Map()
  for (const event of [...(dueResult.data || []), ...(staleResult.data || [])]) map.set(event.id, event)
  const events = [...map.values()].slice(0, limit)
  const maxAttempts = Math.max(1, Math.min(20, Number(connection.max_retry_attempts) || 8))
  const backoffSeconds = Math.max(5, Math.min(3600, Number(connection.retry_backoff_seconds) || 30))
  const deadLetterEnabled = connection.dead_letter_enabled !== false
  const crmKey = open(connection.crm_api_key)
  let sent = 0, failed = 0, skipped = 0, deadLettered = 0, recoveredStale = 0

  for (const event of events) {
    const attempt = Number(event.attempts || 0) + 1
    const claimAt = new Date().toISOString()
    let claim = supabaseCloudAdmin.from("anaira_crm_event_contracts")
      .update({ status: "processing", attempts: attempt, processing_started_at: claimAt, last_attempt_at: claimAt, updated_at: claimAt })
      .eq("id", event.id).eq("restaurant_id", connection.restaurant_id).eq("status", event.status)
    if (event.status === "processing") claim = claim.lte("updated_at", staleCutoff)
    const { data: claimed, error: claimError } = await claim.select("id").maybeSingle()
    if (claimError) throw claimError
    if (!claimed) { skipped += 1; continue }
    if (event.status === "processing") recoveredStale += 1

    if (attempt > maxAttempts) {
      if (deadLetterEnabled) {
        const { error } = await supabaseCloudAdmin.from("anaira_crm_event_contracts")
          .update({ status: "dead_letter", next_retry_at: null, processing_started_at: null, last_error: "Maximum retry attempts exceeded", updated_at: new Date().toISOString() })
          .eq("id", event.id).eq("restaurant_id", connection.restaurant_id).eq("status", "processing")
        if (error) throw error
        deadLettered += 1
      } else {
        await supabaseCloudAdmin.from("anaira_crm_event_contracts")
          .update({ status: "failed", next_retry_at: null, processing_started_at: null, last_error: "Maximum retry attempts exceeded; dead-letter is disabled", updated_at: new Date().toISOString() })
          .eq("id", event.id).eq("restaurant_id", connection.restaurant_id).eq("status", "processing")
        skipped += 1
      }
      continue
    }

    try {
      const response = await fetch(`${String(connection.crm_base_url).replace(/\\/+$/, "")}/api/integrations/restaurant/events`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-anaira-crm-key": crmKey,
          "x-anaira-event-id": event.event_id,
          "x-anaira-idempotency-key": event.idempotency_key,
        },
        body: JSON.stringify(event.payload),
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok || result.ok === false) throw new Error(result.error || `CRM webhook HTTP ${response.status}`)
      const { error } = await supabaseCloudAdmin.from("anaira_crm_event_contracts")
        .update({ status: "sent", last_error: null, next_retry_at: null, processing_started_at: null, sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("id", event.id).eq("restaurant_id", connection.restaurant_id).eq("status", "processing")
      if (error) throw error
      sent += 1
    } catch (error) {
      const message = String(error?.message || "CRM event delivery failed").slice(0, 1000)
      const deadLetter = attempt >= maxAttempts && deadLetterEnabled
      const delayMs = Math.min(3600000, backoffSeconds * 1000 * Math.pow(2, Math.min(attempt - 1, 10)))
      const { error } = await supabaseCloudAdmin.from("anaira_crm_event_contracts")
        .update({
          status: deadLetter ? "dead_letter" : "failed",
          last_error: message,
          next_retry_at: deadLetter ? null : new Date(Date.now() + delayMs).toISOString(),
          processing_started_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", event.id).eq("restaurant_id", connection.restaurant_id).eq("status", "processing")
      if (error) throw error
      if (deadLetter) deadLettered += 1
      failed += 1
    }
  }

  const status = failed || deadLettered ? "failed" : sent ? "sent" : "idle"
  await supabaseCloudAdmin.from("anaira_crm_connections")
    .update({ last_event_at: new Date().toISOString(), last_event_status: status, ...(sent ? { last_sync_at: new Date().toISOString() } : {}), updated_at: new Date().toISOString() })
    .eq("id", connection.id).eq("restaurant_id", connection.restaurant_id)
  await logEvent(connection.restaurant_id, connection.id, actorUserId, "retry_batch",
    failed || deadLettered ? "warning" : "info",
    `CRM retry batch completed: ${sent} sent, ${failed} failed, ${deadLettered} dead-lettered.`,
    { sent, failed, skipped, recovered_stale: recoveredStale, dead_lettered: deadLettered })
  return { sent, failed, skipped, recovered_stale: recoveredStale, dead_lettered: deadLettered, status }
}

export async function GET(request) {
  try {
    const auth = await admin(request)
    if (auth.error) return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status })
    const restaurantId = String(new URL(request.url).searchParams.get("restaurant_id") || "").trim()

    const [restaurantsResult, connectionsResult] = await Promise.all([
      supabaseCloudAdmin.from("restaurants").select("id,name,status").order("name", { ascending: true }),
      (() => {
        let query = supabaseCloudAdmin.from("anaira_crm_connections").select("*").order("updated_at", { ascending: false })
        return restaurantId ? query.eq("restaurant_id", restaurantId) : query
      })(),
    ])
    if (restaurantsResult.error) throw restaurantsResult.error
    if (connectionsResult.error) throw connectionsResult.error

    const connectionIds = (connectionsResult.data || []).map(row => row.id)
    let logs = []
    let settings = []
    let reconciliations = []
    if (connectionIds.length) {
      const [logsResult, settingsResult, reconciliationResult] = await Promise.all([
        supabaseCloudAdmin.from("anaira_crm_integration_logs").select("id,restaurant_id,connection_id,action,severity,message,metadata,created_at").in("connection_id", connectionIds).order("created_at", { ascending: false }).limit(100),
        supabaseCloudAdmin.from("anaira_crm_integration_settings").select("id,restaurant_id,connection_id,integration_code,policy,capabilities,event_allowlist,field_mapping,retry_policy,updated_at").in("connection_id", connectionIds),
        supabaseCloudAdmin.from("anaira_crm_reconciliation").select("id,restaurant_id,connection_id,scope,status,source_count,destination_count,mismatch_count,mismatches,started_at,completed_at,error").in("connection_id", connectionIds).order("started_at", { ascending: false }).limit(50),
      ])
      if (logsResult.error) throw logsResult.error
      if (settingsResult.error) throw settingsResult.error
      if (reconciliationResult.error) throw reconciliationResult.error
      logs = logsResult.data || []
      settings = settingsResult.data || []
      reconciliations = reconciliationResult.data || []
    }

    return NextResponse.json({
      ok: true,
      restaurants: restaurantsResult.data || [],
      connections: (connectionsResult.data || []).map(cleanConnection),
      settings, logs, reconciliations,
      defaults: { capabilities: DEFAULT_CAPS, events: DEFAULT_EVENTS },
    }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("CRM HUB GET ERROR:", error)
    return NextResponse.json({ ok: false, error: error?.message || "Unable to load CRM Hub" }, { status: 500 })
  }
}

export async function POST(request) {
  try {
    const auth = await admin(request)
    if (auth.error) return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status })
    const body = await request.json().catch(() => ({}))
    const restaurantId = String(body.restaurant_id || "").trim()
    const action = String(body.action || "").trim().toLowerCase()
    if (!restaurantId) return NextResponse.json({ ok: false, error: "Select a restaurant" }, { status: 400 })

    const { data: restaurant, error: restaurantError } = await supabaseCloudAdmin
      .from("restaurants").select("id,name,slug,status").eq("id", restaurantId).maybeSingle()
    if (restaurantError) throw restaurantError
    if (!restaurant) return NextResponse.json({ ok: false, error: "Restaurant not found" }, { status: 404 })

    const { data: existing, error: existingError } = await supabaseCloudAdmin
      .from("anaira_crm_connections").select("*").eq("restaurant_id", restaurantId).maybeSingle()
    if (existingError) throw existingError

    if (action === "generate_key") {
      const apiKey = "anr_" + crypto.randomBytes(30).toString("base64url")
      const { data: connection, error } = await supabaseCloudAdmin
        .from("anaira_crm_connections")
        .upsert({
          restaurant_id: restaurantId,
          restaurant_api_key_hash: crypto.createHash("sha256").update(apiKey).digest("hex"),
          restaurant_api_key_last4: apiKey.slice(-4),
          status: "disconnected", enabled: false, revoked_at: null,
          updated_by: auth.userId, updated_at: new Date().toISOString(),
        }, { onConflict: "restaurant_id" })
        .select(SAFE_CONNECTION_FIELDS).single()
      if (error) throw error
      await logEvent(restaurantId, connection.id, auth.userId, "generate_key", "warning", "Restaurant integration key generated or rotated.")
      return NextResponse.json({ ok: true, generated_api_key: apiKey, connection: cleanConnection(connection) }, {
        headers: { "Cache-Control": "no-store" },
      })
    }

    if (action === "disconnect") {
      if (existing) {
        const { error } = await supabaseCloudAdmin.from("anaira_crm_connections")
          .update({ status: "disconnected", enabled: false, revoked_at: new Date().toISOString(), updated_by: auth.userId, updated_at: new Date().toISOString() })
          .eq("id", existing.id).eq("restaurant_id", restaurantId)
        if (error) throw error
        await logEvent(restaurantId, existing.id, auth.userId, "disconnect", "warning", "CRM bridge disconnected and restaurant integration key revoked.")
      }
      return NextResponse.json({ ok: true, status: "disconnected" })
    }

    if (action === "save") {
      const baseUrl = validateBaseUrl(body.crm_base_url)
      const suppliedCrmKey = String(body.crm_api_key || "").trim()
      const encryptedCrmKey = suppliedCrmKey ? seal(suppliedCrmKey) : existing?.crm_api_key
      if (!encryptedCrmKey) throw new Error("CRM callback key is required")
      let restaurantKeyHash = existing?.restaurant_api_key_hash || null
      let restaurantKeyLast4 = existing?.restaurant_api_key_last4 || null
      let generatedApiKey = null
      if (!restaurantKeyHash) {
        generatedApiKey = "anr_" + crypto.randomBytes(30).toString("base64url")
        restaurantKeyHash = crypto.createHash("sha256").update(generatedApiKey).digest("hex")
        restaurantKeyLast4 = generatedApiKey.slice(-4)
      }

      const enabled = body.enabled !== false
      const syncMode = ["event_driven", "incremental", "manual"].includes(String(body.sync_mode)) ? String(body.sync_mode) : "event_driven"
      const maxAttempts = Math.max(1, Math.min(20, Math.trunc(Number(body.max_retry_attempts) || 8)))
      const backoffSeconds = Math.max(5, Math.min(3600, Math.trunc(Number(body.retry_backoff_seconds) || 30)))
      const capabilities = cleanCapabilities(body.capabilities)
      const eventAllowlist = cleanEvents(body.event_allowlist)
      const fieldMapping = cleanMapping(body.field_mapping || {})

      const { data: connection, error } = await supabaseCloudAdmin
        .from("anaira_crm_connections")
        .upsert({
          restaurant_id: restaurantId, crm_base_url: baseUrl, crm_api_key: encryptedCrmKey,
          restaurant_api_key_hash: restaurantKeyHash, restaurant_api_key_last4: restaurantKeyLast4,
          status: enabled ? "connected" : "disconnected", enabled, revoked_at: enabled ? null : new Date().toISOString(),
          sync_mode: syncMode, retry_enabled: body.retry_enabled !== false,
          max_retry_attempts: maxAttempts, retry_backoff_seconds: backoffSeconds,
          dead_letter_enabled: body.dead_letter_enabled !== false,
          webhook_enabled: body.webhook_enabled !== false, event_enabled: body.event_enabled !== false,
          capabilities, event_allowlist: eventAllowlist, field_mapping: fieldMapping,
          updated_by: auth.userId, last_error: null, updated_at: new Date().toISOString(),
        }, { onConflict: "restaurant_id" })
        .select(SAFE_CONNECTION_FIELDS).single()
      if (error) throw error

      const policy = {
        enabled, sync_mode: syncMode, retry_enabled: body.retry_enabled !== false,
        max_retry_attempts: maxAttempts, retry_backoff_seconds: backoffSeconds,
        dead_letter_enabled: body.dead_letter_enabled !== false,
        webhook_enabled: body.webhook_enabled !== false, event_enabled: body.event_enabled !== false,
      }
      const { error: settingsError } = await supabaseCloudAdmin
        .from("anaira_crm_integration_settings")
        .upsert({
          restaurant_id: restaurantId, connection_id: connection.id, integration_code: "anaira-crm",
          policy, capabilities, event_allowlist: eventAllowlist, field_mapping: fieldMapping,
          retry_policy: {
            enabled: body.retry_enabled !== false, max_attempts: maxAttempts,
            backoff_seconds: backoffSeconds, dead_letter: body.dead_letter_enabled !== false,
          },
          updated_at: new Date().toISOString(),
        }, { onConflict: "connection_id,integration_code" })
      if (settingsError) throw settingsError

      // Keep the normalized mapping table in sync with the JSON mapping editor.
      const { error: deleteMappingError } = await supabaseCloudAdmin
        .from("anaira_crm_field_mappings").delete().eq("connection_id", connection.id)
      if (deleteMappingError) throw deleteMappingError
      const mappingRows = []
      for (const [entityType, fields] of Object.entries(fieldMapping)) {
        if (!fields || typeof fields !== "object" || Array.isArray(fields)) continue
        for (const [sourceField, target] of Object.entries(fields)) {
          const destinationField = typeof target === "string" ? target : target?.destination_field
          if (typeof destinationField === "string" && destinationField.trim()) {
            mappingRows.push({
              restaurant_id: restaurantId, connection_id: connection.id, entity_type: entityType,
              source_field: sourceField, destination_field: destinationField.trim(),
              transform: typeof target === "object" ? (target.transform || null) : null,
              enabled: target?.enabled !== false,
            })
          }
        }
      }
      if (mappingRows.length) {
        const { error: insertMappingError } = await supabaseCloudAdmin.from("anaira_crm_field_mappings").insert(mappingRows)
        if (insertMappingError) throw insertMappingError
      }

      await logEvent(restaurantId, connection.id, auth.userId, "save", "info", "CRM Integration Hub settings saved.", {
        enabled, sync_mode: syncMode, event_count: eventAllowlist.length, field_mapping_count: mappingRows.length,
      })
      return NextResponse.json({ ok: true, connection: cleanConnection(connection), generated_api_key: generatedApiKey }, {
        headers: { "Cache-Control": "no-store" },
      })
    }

    if (!existing) throw new Error("CRM connection is not configured")
    if (existing.status !== "connected" || existing.revoked_at || existing.enabled === false) {
      throw new Error("CRM connection is not active")
    }
    const baseUrl = validateBaseUrl(existing.crm_base_url)
    const crmKey = open(existing.crm_api_key)

    if (action === "retry") {
      if (!existing || existing.status !== "connected" || existing.revoked_at || existing.enabled === false) {
        throw new Error("CRM connection is not active")
      }
      const summary = await retryOutbox(existing, auth.userId)
      return NextResponse.json({ ok: summary.failed === 0 && summary.dead_lettered === 0, retry: summary }, {
        status: summary.failed || summary.dead_lettered ? 409 : 200,
      })
    }

    if (action === "test") {
      const response = await fetch(`${baseUrl}/api/integrations/restaurant/health`, {
        method: "GET",
        headers: { "x-anaira-crm-key": crmKey, accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
      })
      const result = await response.json().catch(() => ({}))
      const healthy = response.ok && result.ok !== false
      const healthStatus = healthy ? "healthy" : "failed"
      const message = healthy ? "CRM callback health check passed." : (result.error || `CRM health HTTP ${response.status}`)
      const { error } = await supabaseCloudAdmin.from("anaira_crm_connections")
        .update({ last_health_check_at: new Date().toISOString(), last_health_status: healthStatus, last_error: healthy ? null : String(message).slice(0, 1000), updated_at: new Date().toISOString() })
        .eq("id", existing.id).eq("restaurant_id", restaurantId)
      if (error) throw error
      await logEvent(restaurantId, existing.id, auth.userId, "health_check", healthy ? "info" : "error", message, { http_status: response.status, latency_ms: result.latency_ms ?? null })
      return NextResponse.json({ ok: healthy, health: healthStatus, latency_ms: result.latency_ms ?? null, error: healthy ? null : message }, {
        status: healthy ? 200 : 502,
      })
    }

    if (action === "reconcile") {
      const { data: run, error: runError } = await supabaseCloudAdmin
        .from("anaira_crm_reconciliation")
        .insert({ restaurant_id: restaurantId, connection_id: existing.id, scope: "customer_360", status: "running" })
        .select("id").single()
      if (runError) throw runError
      try {
        const [customers, orders, menuItems] = await Promise.all([
          supabaseCloudAdmin.from("customers").select("id", { count: "exact", head: true }).eq("restaurant_id", restaurantId),
          supabaseCloudAdmin.from("orders").select("id", { count: "exact", head: true }).eq("restaurant_id", restaurantId),
          supabaseCloudAdmin.from("menu_items").select("id", { count: "exact", head: true }).eq("restaurant_id", restaurantId),
        ])
        for (const result of [customers, orders, menuItems]) if (result.error) throw result.error
        const snapshot = {
          restaurant_id: restaurantId, business_id: restaurantId,
          restaurant: { id: restaurant.id, name: restaurant.name, slug: restaurant.slug },
          counts: { customers: customers.count || 0, orders: orders.count || 0, menu_items: menuItems.count || 0 },
          source_of_truth: "restaurant_saas", generated_at: new Date().toISOString(),
        }
        const response = await fetch(`${baseUrl}/api/integrations/restaurant/reconcile`, {
          method: "POST",
          headers: {
            "content-type": "application/json", "x-anaira-crm-key": crmKey,
            "x-anaira-idempotency-key": `reconcile:${restaurantId}:${run.id}`,
          },
          body: JSON.stringify({
            event_id: run.id, event_type: "restaurant.customer360.reconcile",
            payload_version: "1.0", source: "restaurant_saas", destination: "crm", snapshot,
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(20000),
        })
        const result = await response.json().catch(() => ({}))
        if (!response.ok || result.ok === false) throw new Error(result.error || `CRM reconciliation HTTP ${response.status}`)
        const mismatchCount = Math.max(0, Number(result.mismatch_count) || 0)
        const destinationCount = Math.max(0, Number(result.destination_count ?? result.customer_count) || 0)
        const status = result.matched === true || result.status === "matched"
          ? "matched"
          : mismatchCount > 0 || result.status === "mismatch" ? "mismatch" : "failed"
        const message = status === "failed" ? "CRM did not confirm a reconciliation result." : null
        const { error: updateError } = await supabaseCloudAdmin.from("anaira_crm_reconciliation")
          .update({
            status, source_count: customers.count || 0, destination_count: destinationCount,
            mismatch_count: mismatchCount, mismatches: Array.isArray(result.mismatches) ? result.mismatches.slice(0, 100) : [],
            completed_at: new Date().toISOString(), error: message,
          })
          .eq("id", run.id).eq("restaurant_id", restaurantId)
        if (updateError) throw updateError
        await supabaseCloudAdmin.from("anaira_crm_connections")
          .update({ last_reconciliation_at: new Date().toISOString(), last_reconciliation_status: status, updated_at: new Date().toISOString() })
          .eq("id", existing.id)
        await logEvent(restaurantId, existing.id, auth.userId, "reconciliation", status === "matched" ? "info" : "warning",
          status === "matched" ? "Customer 360 reconciliation matched." : "CRM reconciliation returned a mismatch or incomplete result.",
          { reconciliation_id: run.id, source_count: customers.count || 0, destination_count: destinationCount, mismatch_count: mismatchCount })
        return NextResponse.json({
          ok: status === "matched",
          reconciliation: { id: run.id, status, source_count: customers.count || 0, destination_count: destinationCount, mismatch_count: mismatchCount, error: message },
        }, { status: status === "matched" ? 200 : 409 })
      } catch (error) {
        const message = String(error?.message || "CRM reconciliation failed").slice(0, 1000)
        await supabaseCloudAdmin.from("anaira_crm_reconciliation")
          .update({ status: "failed", completed_at: new Date().toISOString(), error: message })
          .eq("id", run.id).eq("restaurant_id", restaurantId)
        await supabaseCloudAdmin.from("anaira_crm_connections")
          .update({ last_reconciliation_at: new Date().toISOString(), last_reconciliation_status: "failed", last_error: message })
          .eq("id", existing.id)
        await logEvent(restaurantId, existing.id, auth.userId, "reconciliation", "error", message, { reconciliation_id: run.id })
        return NextResponse.json({ ok: false, error: message, reconciliation_id: run.id }, { status: 502 })
      }
    }

    return NextResponse.json({ ok: false, error: "Unsupported CRM Hub action" }, { status: 400 })
  } catch (error) {
    console.error("CRM HUB POST ERROR:", error)
    const message = error?.message || "CRM Hub action failed"
    const status = /super admin access/i.test(message) ? 403 : /authentication|session/i.test(message) ? 401 : 400
    return NextResponse.json({ ok: false, error: message }, { status })
  }
}
