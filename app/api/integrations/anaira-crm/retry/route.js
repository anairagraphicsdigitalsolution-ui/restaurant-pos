import { NextResponse } from "next/server"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { requireApiUser } from "@/lib/serverAuth"
import { resolveRestaurantForUser } from "@/lib/restaurantResolver"
import crypto from "node:crypto"

const secret = () => {
  const value = process.env.ANAIRA_SECRET_KEY || process.env.ANAIRA_SECRET
  if (!value) throw new Error("ANAIRA_SECRET_KEY is required")
  return crypto.createHash("sha256").update(value).digest()
}

const open = value => {
  const [iv, tag, encrypted] = String(value || "").split(".")
  if (!iv || !tag || !encrypted) throw new Error("Stored CRM credential is invalid")
  const decipher = crypto.createDecipheriv("aes-256-gcm", secret(), Buffer.from(iv, "base64"))
  decipher.setAuthTag(Buffer.from(tag, "base64"))
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, "base64")),
    decipher.final(),
  ]).toString("utf8")
}

export const runtime = "nodejs"

export async function POST(req) {
  try {
    const user = await requireApiUser(req)
    const { restaurantId, role } = await resolveRestaurantForUser(user)
    if (!restaurantId) {
      return NextResponse.json({ ok: false, error: "Restaurant profile not found" }, { status: 403 })
    }
    if (!["admin", "super_admin"].includes(String(role || user.role || "").toLowerCase())) {
      return NextResponse.json({ ok: false, error: "Admin access required" }, { status: 403 })
    }

    const body = await req.json().catch(() => ({}))
    const action = String(body.action || "retry").trim().toLowerCase()

    if (action === "recover_dead_letter") {
      const eventId = String(body.event_id || "").trim()
      if (!eventId || eventId.length > 180) {
        return NextResponse.json({ ok: false, error: "A valid event_id is required" }, { status: 400 })
      }

      const { data: recovered, error: recoveryError } = await supabaseCloudAdmin
        .from("anaira_crm_event_contracts")
        .update({
          status: "pending",
          attempts: 0,
          next_retry_at: new Date().toISOString(),
          processing_started_at: null,
          last_attempt_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("restaurant_id", restaurantId)
        .eq("event_id", eventId)
        .eq("status", "dead_letter")
        .select("id,event_id,status")
        .maybeSingle()
      if (recoveryError) throw recoveryError
      if (!recovered) {
        return NextResponse.json({ ok: false, error: "Dead-letter event not found for this restaurant" }, { status: 404 })
      }
      return NextResponse.json({ ok: true, recovered: 1, event: recovered })
    }

    if (action !== "retry") {
      return NextResponse.json({ ok: false, error: "Unsupported CRM retry action" }, { status: 400 })
    }

    const { data: connection, error: connectionError } = await supabaseCloudAdmin
      .from("anaira_crm_connections")
      .select("crm_base_url,crm_api_key,status,enabled,retry_enabled,max_retry_attempts,retry_backoff_seconds,dead_letter_enabled,event_enabled,event_allowlist,revoked_at")
      .eq("restaurant_id", restaurantId)
      .eq("status", "connected")
      .is("revoked_at", null)
      .maybeSingle()
    if (connectionError) throw connectionError
    if (!connection || connection.revoked_at || connection.enabled === false) throw new Error("CRM connection is not active")
    if (connection.retry_enabled === false) throw new Error("CRM automatic retry is disabled in Integration Hub")
    if (connection.event_enabled === false) throw new Error("CRM event sync is disabled in Integration Hub")

    const requestedLimit = Number(body.limit || 20)
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(50, Math.max(1, Math.trunc(requestedLimit)))
      : 20
    const now = new Date()
    const nowIso = now.toISOString()
    const staleCutoff = new Date(now.getTime() - 5 * 60 * 1000).toISOString()

    const [dueResult, staleResult] = await Promise.all([
      supabaseCloudAdmin
        .from("anaira_crm_event_contracts")
        .select("id,event_id,idempotency_key,payload,status,attempts,updated_at")
        .eq("restaurant_id", restaurantId)
        .in("status", ["pending", "failed"])
        .or(`next_retry_at.is.null,next_retry_at.lte.${nowIso}`)
        .order("created_at", { ascending: true })
        .limit(limit),
      supabaseCloudAdmin
        .from("anaira_crm_event_contracts")
        .select("id,event_id,idempotency_key,payload,status,attempts,updated_at")
        .eq("restaurant_id", restaurantId)
        .eq("status", "processing")
        .lte("updated_at", staleCutoff)
        .order("updated_at", { ascending: true })
        .limit(limit),
    ])
    if (dueResult.error) throw dueResult.error
    if (staleResult.error) throw staleResult.error

    const eventMap = new Map()
    for (const event of [...(dueResult.data || []), ...(staleResult.data || [])]) {
      eventMap.set(event.id, event)
    }
    const events = [...eventMap.values()].slice(0, limit)
    const apiKey = open(connection.crm_api_key)
    const maxAttempts = Math.max(1, Math.min(20, Number(connection.max_retry_attempts) || 8))
    const backoffSeconds = Math.max(5, Math.min(3600, Number(connection.retry_backoff_seconds) || 30))
    const deadLetterEnabled = connection.dead_letter_enabled !== false
    let sent = 0
    let failed = 0
    let skipped = 0
    let recoveredStale = 0
    let deadLettered = 0

    const allowedEvents = Array.isArray(connection.event_allowlist) ? connection.event_allowlist : []
    for (const event of events) {
      const normalizedEvent = String(event.event_type || "").startsWith("restaurant.") ? String(event.event_type).slice("restaurant.".length) : String(event.event_type || "")
      if (allowedEvents.length && !allowedEvents.includes(event.event_type) && !allowedEvents.includes(normalizedEvent)) {
        skipped += 1
        continue
      }
      const attempt = Number(event.attempts || 0) + 1
      const claimNow = new Date().toISOString()
      let claimQuery = supabaseCloudAdmin
        .from("anaira_crm_event_contracts")
        .update({
          status: "processing",
          attempts: attempt,
          processing_started_at: claimNow,
          last_attempt_at: claimNow,
          updated_at: claimNow,
        })
        .eq("id", event.id)
        .eq("restaurant_id", restaurantId)
        .eq("status", event.status)

      if (event.status === "processing") {
        claimQuery = claimQuery.lte("updated_at", staleCutoff)
      }

      const { data: claimed, error: claimError } = await claimQuery
        .select("id")
        .maybeSingle()
      if (claimError) throw claimError
      if (!claimed) {
        skipped += 1
        continue
      }
      if (event.status === "processing") recoveredStale += 1

      if (attempt > maxAttempts && deadLetterEnabled) {
        const { error } = await supabaseCloudAdmin
          .from("anaira_crm_event_contracts")
          .update({
            status: "dead_letter",
            next_retry_at: null,
            processing_started_at: null,
            last_error: "Processing lease expired after maximum retry attempts",
            updated_at: new Date().toISOString(),
          })
          .eq("id", event.id)
          .eq("restaurant_id", restaurantId)
          .eq("status", "processing")
        if (error) throw error
        deadLettered += 1
        continue
      }

      try {
        const response = await fetch(
          `${String(connection.crm_base_url).replace(/\/+$/, "")}/api/integrations/restaurant/events`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-anaira-crm-key": apiKey,
              "x-anaira-event-id": event.event_id,
              "x-anaira-idempotency-key": event.idempotency_key,
            },
            body: JSON.stringify(event.payload),
            cache: "no-store",
            signal: AbortSignal.timeout(15000),
          }
        )
        const result = await response.json().catch(() => ({}))
        if (!response.ok || result.ok === false) {
          throw new Error(result.error || `CRM webhook HTTP ${response.status}`)
        }

        const { error: sentError } = await supabaseCloudAdmin
          .from("anaira_crm_event_contracts")
          .update({
            status: "sent",
            last_error: null,
            next_retry_at: null,
            processing_started_at: null,
            sent_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", event.id)
          .eq("restaurant_id", restaurantId)
          .eq("status", "processing")
        if (sentError) throw sentError
        sent += 1
      } catch (error) {
        const deadLetter = attempt >= maxAttempts && deadLetterEnabled
        const delayMs = Math.min(3600000, backoffSeconds * 1000 * Math.pow(2, Math.min(attempt - 1, 10)))
        const { error: failureUpdateError } = await supabaseCloudAdmin
          .from("anaira_crm_event_contracts")
          .update({
            status: deadLetter ? "dead_letter" : "failed",
            last_error: String(error?.message || "CRM delivery failed").slice(0, 1000),
            next_retry_at: deadLetter ? null : new Date(Date.now() + delayMs).toISOString(),
            processing_started_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", event.id)
          .eq("restaurant_id", restaurantId)
          .eq("status", "processing")
        if (failureUpdateError) {
          console.error("CRM RETRY FAILURE STATE UPDATE:", failureUpdateError)
        }
        if (deadLetter) deadLettered += 1
        failed += 1
      }
    }

    const eventStatus = failed > 0 || deadLettered > 0 ? "failed" : sent > 0 ? "sent" : "idle"
    await supabaseCloudAdmin
      .from("anaira_crm_connections")
      .update({
        last_event_at: new Date().toISOString(),
        last_event_status: eventStatus,
        ...(sent > 0 ? { last_sync_at: new Date().toISOString() } : {}),
        last_error: failed > 0 ? "One or more CRM event deliveries failed; see event outbox." : null,
        updated_at: new Date().toISOString(),
      })
      .eq("restaurant_id", restaurantId)
      .eq("status", "connected")
      .is("revoked_at", null)

    return NextResponse.json({
      ok: failed === 0 && deadLettered === 0,
      sent,
      failed,
      skipped,
      recovered_stale: recoveredStale,
      dead_lettered: deadLettered,
      status: eventStatus,
    })
  } catch (error) {
    const message = error?.message || "CRM retry failed"
    const status = /admin access|permission|restaurant profile/i.test(message) ? 403 : 500
    return NextResponse.json({ ok: false, error: message }, { status })
  }
}
