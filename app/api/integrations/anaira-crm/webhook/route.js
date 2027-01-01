import { NextResponse } from "next/server"
import crypto from "node:crypto"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"

export const runtime = "nodejs"

const hash = value => crypto.createHash("sha256").update(String(value)).digest("hex")
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

async function authenticate(request) {
  const key = String(request.headers.get("x-anaira-restaurant-key") || "").trim()
  if (!key || key.length > 180) throw Object.assign(new Error("Restaurant integration key required"), { status: 401 })
  const { data: connection, error } = await supabaseCloudAdmin
    .from("anaira_crm_connections")
    .select("id,restaurant_id,status,enabled,webhook_enabled,event_allowlist,revoked_at")
    .eq("restaurant_api_key_hash", hash(key))
    .eq("status", "connected")
    .eq("enabled", true)
    .eq("webhook_enabled", true)
    .is("revoked_at", null)
    .maybeSingle()
  if (error) throw error
  if (!connection) throw Object.assign(new Error("Invalid, revoked or disabled integration key"), { status: 401 })
  return connection
}

function cleanText(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : ""
}

async function applyCustomerEvent(connection, eventType, payload) {
  const customer = payload.customer && typeof payload.customer === "object" ? payload.customer : payload
  const customerId = String(customer.restaurant_customer_id || customer.customer_id || customer.id || "").trim()
  const phone = cleanText(customer.phone, 40)
  const name = cleanText(customer.name, 160)
  const email = cleanText(customer.email, 254).toLowerCase()
  const restaurantId = connection.restaurant_id

  if (eventType === "loyalty.updated") {
    const points = Number(customer.loyalty_points ?? customer.points)
    if (!Number.isSafeInteger(points) || points < 0 || points > 100000000) {
      throw new Error("loyalty.updated requires a valid non-negative loyalty_points value")
    }
    let query = supabaseCloudAdmin.from("customers").update({ loyalty_points: points, updated_at: new Date().toISOString() }).eq("restaurant_id", restaurantId)
    if (UUID_RE.test(customerId)) query = query.eq("id", customerId)
    else if (phone) query = query.eq("phone", phone)
    else throw new Error("Loyalty event must identify a restaurant customer")
    const { data, error } = await query.select("id").maybeSingle()
    if (error) throw error
    if (!data) throw new Error("Customer for loyalty update was not found in this restaurant")
    return { customer_id: data.id, updated: true }
  }

  if (!["customer.created", "customer.updated"].includes(eventType)) return { accepted: true, applied: false }

  const patch = {
    ...(name ? { name } : {}),
    ...(email ? { email } : {}),
    ...(typeof customer.whatsapp_opt_in === "boolean" ? { whatsapp_opt_in: customer.whatsapp_opt_in } : {}),
    ...(typeof customer.marketing_opt_in === "boolean" ? { marketing_opt_in: customer.marketing_opt_in } : {}),
    ...(Array.isArray(customer.tags) ? { tags: customer.tags.filter(x => typeof x === "string").map(x => x.trim().slice(0, 60)).slice(0, 50) } : {}),
    updated_at: new Date().toISOString(),
  }
  if (customer.birthday && /^\d{4}-\d{2}-\d{2}$/.test(String(customer.birthday))) patch.birthday = customer.birthday

  if (eventType === "customer.created") {
    if (phone) {
      const { data: existing, error: lookupError } = await supabaseCloudAdmin.from("customers")
        .select("id").eq("restaurant_id", restaurantId).eq("phone", phone).maybeSingle()
      if (lookupError) throw lookupError
      if (existing) {
        const { error } = await supabaseCloudAdmin.from("customers")
          .update({ name: name || phone, ...patch }).eq("id", existing.id).eq("restaurant_id", restaurantId)
        if (error) throw error
        return { customer_id: existing.id, updated: true }
      }
    }
    const { data: inserted, error: insertError } = await supabaseCloudAdmin.from("customers")
      .insert({ restaurant_id: restaurantId, name: name || phone || "CRM Customer", phone: phone || null, email: email || null, ...patch })
      .select("id").single()
    if (insertError) throw insertError
    return { customer_id: inserted.id, created: true }
  }

  let query = supabaseCloudAdmin.from("customers").update(patch).eq("restaurant_id", restaurantId)
  if (UUID_RE.test(customerId)) query = query.eq("id", customerId)
  else if (phone) query = query.eq("phone", phone)
  else throw new Error("Customer event must include restaurant_customer_id or phone")
  const { data, error } = await query.select("id").maybeSingle()
  if (error) throw error
  if (!data && eventType === "customer.created" && name) {
    const { data: inserted, error: insertError } = await supabaseCloudAdmin.from("customers")
      .insert({ restaurant_id: restaurantId, name, phone: phone || null, email: email || null, ...patch })
      .select("id").single()
    if (insertError) throw insertError
    return { customer_id: inserted.id, created: true }
  }
  if (!data) throw new Error("Customer for CRM event was not found in this restaurant")
  return { customer_id: data.id, updated: true }
}

export async function POST(request) {
  let connection
  let eventRow
  try {
    connection = await authenticate(request)
    const body = await request.json().catch(() => ({}))
    const eventId = cleanText(body.event_id || body.idempotency_key, 180)
    const eventType = cleanText(body.event_type || body.type, 120).toLowerCase()
    const payloadVersion = cleanText(body.payload_version || "1.0", 20)
    const payload = body.payload && typeof body.payload === "object" && !Array.isArray(body.payload) ? body.payload : {}
    if (!eventId || !eventType) {
      return NextResponse.json({ ok: false, error: "event_id and event_type are required" }, { status: 400 })
    }
    if (body.tenant_id && String(body.tenant_id) !== connection.restaurant_id) {
      return NextResponse.json({ ok: false, error: "Tenant mismatch" }, { status: 403 })
    }
    if (body.business_id && String(body.business_id) !== connection.restaurant_id) {
      return NextResponse.json({ ok: false, error: "Business mismatch" }, { status: 403 })
    }
    const allowlist = Array.isArray(connection.event_allowlist) ? connection.event_allowlist : []
    if (allowlist.length && !allowlist.includes(eventType)) {
      return NextResponse.json({ ok: false, error: "Event type is not enabled for this connection" }, { status: 403 })
    }

    const eventPayload = {
      event_id: eventId,
      event_type: eventType,
      tenant_id: connection.restaurant_id,
      business_id: connection.restaurant_id,
      entity_id: cleanText(body.entity_id, 180) || null,
      payload_version: payloadVersion,
      idempotency_key: cleanText(body.idempotency_key || eventId, 180),
      source: "crm",
      destination: "restaurant_saas",
      payload,
      timestamp: body.timestamp || new Date().toISOString(),
    }

    const { data: inserted, error: insertError } = await supabaseCloudAdmin
      .from("anaira_crm_webhook_events")
      .insert({
        restaurant_id: connection.restaurant_id,
        connection_id: connection.id,
        event_id: eventId,
        event_type: eventType,
        business_id: connection.restaurant_id,
        entity_id: eventPayload.entity_id,
        payload_version: payloadVersion,
        idempotency_key: eventPayload.idempotency_key,
        source: "crm",
        destination: "restaurant_saas",
        payload: eventPayload,
        status: "received",
        attempts: 0,
      })
      .select("id,status,attempts")
      .single()

    if (insertError?.code === "23505") {
      const { data: existing, error: lookupError } = await supabaseCloudAdmin
        .from("anaira_crm_webhook_events")
        .select("id,status,attempts")
        .eq("restaurant_id", connection.restaurant_id)
        .eq("event_id", eventId)
        .maybeSingle()
      if (lookupError) throw lookupError
      if (existing?.status === "processed") {
        return NextResponse.json({ ok: true, duplicate: true, event_id: eventId, status: "processed" })
      }
      if (existing?.status === "processing") {
        return NextResponse.json({ ok: true, duplicate: true, event_id: eventId, status: "processing" }, { status: 202 })
      }
      if (!existing) throw new Error("Duplicate webhook event could not be loaded")
      const { data: claimed, error: claimError } = await supabaseCloudAdmin
        .from("anaira_crm_webhook_events")
        .update({ status: "processing", attempts: Number(existing.attempts || 0) + 1, updated_at: new Date().toISOString() })
        .eq("id", existing.id)
        .eq("restaurant_id", connection.restaurant_id)
        .in("status", ["received", "failed"])
        .select("id,status,attempts")
        .maybeSingle()
      if (claimError) throw claimError
      if (!claimed) return NextResponse.json({ ok: true, duplicate: true, event_id: eventId, status: "processing" }, { status: 202 })
      eventRow = claimed
    } else if (insertError) {
      throw insertError
    } else {
      const { data: claimed, error: claimError } = await supabaseCloudAdmin
        .from("anaira_crm_webhook_events")
        .update({ status: "processing", attempts: 1, updated_at: new Date().toISOString() })
        .eq("id", inserted.id)
        .eq("status", "received")
        .select("id,status,attempts")
        .single()
      if (claimError) throw claimError
      eventRow = claimed
    }

    const result = await applyCustomerEvent(connection, eventType, payload)
    const { error: doneError } = await supabaseCloudAdmin
      .from("anaira_crm_webhook_events")
      .update({ status: "processed", processed_at: new Date().toISOString(), next_attempt_at: null, last_error: null, updated_at: new Date().toISOString() })
      .eq("id", eventRow.id)
      .eq("restaurant_id", connection.restaurant_id)
      .eq("status", "processing")
    if (doneError) throw doneError

    await supabaseCloudAdmin.from("anaira_crm_integration_logs").insert({
      restaurant_id: connection.restaurant_id,
      connection_id: connection.id,
      action: "inbound_webhook",
      severity: "info",
      message: "CRM event processed by Restaurant SaaS.",
      metadata: { event_id: eventId, event_type: eventType, result },
    })
    return NextResponse.json({ ok: true, event_id: eventId, status: "processed", result })
  } catch (error) {
    const message = String(error?.message || "CRM webhook processing failed").slice(0, 1000)
    if (eventRow?.id && connection?.restaurant_id) {
      await supabaseCloudAdmin.from("anaira_crm_webhook_events")
        .update({ status: "failed", last_error: message, next_attempt_at: new Date(Date.now() + 30000).toISOString(), updated_at: new Date().toISOString() })
        .eq("id", eventRow.id).eq("restaurant_id", connection.restaurant_id).eq("status", "processing")
    }
    const status = error?.status || (/integration key|invalid.*key/i.test(message) ? 401 : 500)
    return NextResponse.json({ ok: false, error: message }, { status })
  }
}
