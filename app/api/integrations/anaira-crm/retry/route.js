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

    const { data: connection, error: connectionError } = await supabaseCloudAdmin
      .from("anaira_crm_connections")
      .select("crm_base_url,crm_api_key,status")
      .eq("restaurant_id", restaurantId)
      .eq("status", "connected")
      .maybeSingle()
    if (connectionError) throw connectionError
    if (!connection) throw new Error("CRM connection is not active")

    const body = await req.json().catch(() => ({}))
    const requestedLimit = Number(body.limit || 20)
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(50, Math.max(1, Math.trunc(requestedLimit)))
      : 20

    const { data: dueEvents, error: eventsError } = await supabaseCloudAdmin
      .from("anaira_crm_event_contracts")
      .select("id,event_id,idempotency_key,payload,status,attempts")
      .eq("restaurant_id", restaurantId)
      .in("status", ["pending", "failed"])
      .or(`next_retry_at.is.null,next_retry_at.lte.${new Date().toISOString()}`)
      .order("created_at", { ascending: true })
      .limit(limit)
    if (eventsError) throw eventsError

    const apiKey = open(connection.crm_api_key)
    let sent = 0
    let failed = 0
    let skipped = 0

    for (const event of dueEvents || []) {
      // Compare-and-set claim: concurrent retry workers may select the same
      // due event, but only one can move its previous state to processing.
      const { data: claimed, error: claimError } = await supabaseCloudAdmin
        .from("anaira_crm_event_contracts")
        .update({ status: "processing" })
        .eq("id", event.id)
        .eq("restaurant_id", restaurantId)
        .eq("status", event.status)
        .select("id")
        .maybeSingle()

      if (claimError) throw claimError
      if (!claimed) {
        skipped += 1
        continue
      }

      const attempt = Number(event.attempts || 0) + 1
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
            attempts: attempt,
            last_error: null,
            next_retry_at: null,
            sent_at: new Date().toISOString(),
          })
          .eq("id", event.id)
          .eq("restaurant_id", restaurantId)
          .eq("status", "processing")
        if (sentError) throw sentError
        sent += 1
      } catch (error) {
        const deadLetter = attempt >= 8
        const delayMs = Math.min(3600000, 30000 * Math.pow(2, attempt - 1))
        const { error: failureUpdateError } = await supabaseCloudAdmin
          .from("anaira_crm_event_contracts")
          .update({
            status: deadLetter ? "dead_letter" : "failed",
            attempts: attempt,
            last_error: String(error?.message || "CRM delivery failed").slice(0, 1000),
            next_retry_at: deadLetter ? null : new Date(Date.now() + delayMs).toISOString(),
          })
          .eq("id", event.id)
          .eq("restaurant_id", restaurantId)
          .eq("status", "processing")
        if (failureUpdateError) {
          console.error("CRM RETRY FAILURE STATE UPDATE:", failureUpdateError)
        }
        failed += 1
      }
    }

    return NextResponse.json({ ok: true, sent, failed, skipped })
  } catch (error) {
    const message = error?.message || "CRM retry failed"
    const status = /admin access|permission|restaurant profile/i.test(message) ? 403 : 500
    return NextResponse.json({ ok: false, error: message }, { status })
  }
}
