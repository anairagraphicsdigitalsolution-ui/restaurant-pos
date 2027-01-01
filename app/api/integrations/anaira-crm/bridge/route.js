import { NextResponse } from "next/server"
import crypto from "node:crypto"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"

export const runtime = "nodejs"

const hash = key => crypto.createHash("sha256").update(String(key)).digest("hex")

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

async function auth(req) {
  const key = String(req.headers.get("x-anaira-restaurant-key") || "").trim()
  if (!key || key.length > 180) throw new Error("Integration key required")
  const { data, error } = await supabaseCloudAdmin
    .from("anaira_crm_connections")
    .select("*")
    .eq("restaurant_api_key_hash", hash(key))
    .eq("status", "connected")
    .eq("enabled", true)
    .is("revoked_at", null)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error("Invalid integration key")
  return data
}

async function snapshot(connection) {
  const restaurantId = connection.restaurant_id
  const customerSyncEnabled = connection.capabilities?.customer !== false && connection.capabilities?.customer360 !== false
  const [restaurant, menuItems, variants, offers, customers] = await Promise.all([
    supabaseCloudAdmin
      .from("restaurants")
      .select("id,name,slug,logo,cover_image,cuisine,description,opening_time,gst_enabled,gst_rate,status")
      .eq("id", restaurantId)
      .single(),
    supabaseCloudAdmin
      .from("menu_items")
      .select("id,name,price,category,image,description,item_type,combo_config")
      .eq("restaurant_id", restaurantId)
      .order("category")
      .order("name")
      .limit(2000),
    supabaseCloudAdmin
      .from("menu_variants")
      .select("id,menu_item_id,name,price_delta,active")
      .eq("restaurant_id", restaurantId)
      .eq("active", true)
      .order("name")
      .limit(5000),
    supabaseCloudAdmin
      .from("offers")
      .select("id,title,discount,discount_type,min_order,max_discount,target_type,target_category,usage_limit,active,valid_from,valid_till")
      .eq("restaurant_id", restaurantId)
      .eq("active", true)
      .limit(500),
    customerSyncEnabled
      ? supabaseCloudAdmin
          .from("customers")
          .select("id,name,phone,email,birthday,loyalty_points,whatsapp_opt_in,marketing_opt_in,tags,total_orders,total_spend,last_visit_at")
          .eq("restaurant_id", restaurantId)
          .order("last_visit_at", { ascending: false })
          .limit(5000)
      : Promise.resolve({ data: [], error: null }),
  ])
  if (restaurant.error) throw restaurant.error
  if (menuItems.error) throw menuItems.error
  if (variants.error) throw variants.error
  if (offers.error) throw offers.error
  if (customers.error) throw customers.error

  const activeVariants = variants.data || []
  const menu = (menuItems.data || []).map(item => ({
    ...item,
    available: true,
    variants: activeVariants.filter(variant => variant.menu_item_id === item.id),
  }))
  return {
    restaurant: restaurant.data,
    menu,
    categories: [...new Set(menu.map(item => item.category).filter(Boolean))].map(name => ({ name })),
    offers: offers.data || [],
    customers: customers.data || [],
    customer_count: (customers.data || []).length,
    customer_sync_enabled: customerSyncEnabled,
    source_of_truth: "restaurant_saas",
    generated_at: new Date().toISOString(),
  }
}

export async function GET(req) {
  try {
    const connection = await auth(req)
    return NextResponse.json({ ok: true, data: await snapshot(connection) })
  } catch (error) {
    const message = error?.message || "CRM bridge request failed"
    return NextResponse.json({ ok: false, error: message }, {
      status: /key|authorized/i.test(message) ? 401 : 500,
    })
  }
}

export async function POST(req) {
  try {
    const connection = await auth(req)
    const body = await req.json().catch(() => ({}))
    if (body.type !== "marketplace.order") {
      return NextResponse.json({ ok: false, error: "Unsupported integration command" }, { status: 400 })
    }
    if (connection.event_enabled === false) {
      return NextResponse.json({ ok: false, error: "CRM event sync is disabled for this restaurant" }, { status: 403 })
    }
    if (connection.capabilities?.orders === false) {
      return NextResponse.json({ ok: false, error: "CRM order capability is disabled for this restaurant" }, { status: 403 })
    }
    const allowlist = Array.isArray(connection.event_allowlist) ? connection.event_allowlist : []
    if (allowlist.length && !allowlist.includes("order.created") && !allowlist.includes("restaurant.order.created")) {
      return NextResponse.json({ ok: false, error: "Order-created event is not enabled in the CRM allowlist" }, { status: 403 })
    }

    const payload = body.payload || {}
    const clientRequestId = String(
      payload.client_request_id || body.idempotency_key || body.event_id || ""
    ).trim()
    if (!clientRequestId || clientRequestId.length > 180) {
      return NextResponse.json({
        ok: false,
        error: "A stable client_request_id or idempotency_key is required",
      }, { status: 400 })
    }

    const items = Array.isArray(payload.items)
      ? payload.items.map(item => ({
          item_id: item.menu_item_id || item.item_id,
          quantity: Number(item.quantity || 1),
          variant_id: item.modifiers?.variant?.id || item.variant_id || null,
          combo_selection: item.combo_selection || item.modifiers?.combo_selection || null,
          cooking_request: item.modifiers?.note || item.cooking_request || null,
        }))
      : []
    if (!items.length || items.length > 50) {
      return NextResponse.json({ ok: false, error: "Between 1 and 50 order items are required" }, { status: 400 })
    }

    const restaurantId = connection.restaurant_id
    const { data: restaurant, error: restaurantError } = await supabaseCloudAdmin
      .from("restaurants")
      .select("slug")
      .eq("id", restaurantId)
      .single()
    if (restaurantError) throw restaurantError
    if (!restaurant?.slug) throw new Error("Restaurant slug is not configured")

    // A database advisory lock and unique order key make concurrent CRM retries
    // return the same order instead of creating duplicate website orders.
    const { data: order, error: orderError } = await supabaseCloudAdmin.rpc(
      "create_anaira_crm_marketplace_order",
      {
        p_slug: restaurant.slug,
        p_restaurant_id: restaurantId,
        p_client_request_id: clientRequestId,
        p_items: items,
        p_overall_note: String(payload.address?.text || payload.note || "").slice(0, 1000),
        p_offer_id: payload.offer_id || null,
        p_customer_name: String(payload.customer?.name || "").slice(0, 160),
        p_customer_phone: String(payload.customer?.phone || "").slice(0, 40),
        p_delivery_address: String(payload.address?.text || "").slice(0, 1000),
        p_order_mode: String(payload.address?.type || "delivery").toLowerCase(),
      }
    )
    if (orderError) throw orderError

    const orderId = order?.order_id
    if (!orderId) throw new Error("CRM order RPC did not return an order id")

    // Use the stable order idempotency key as the event id too. Insert-only
    // semantics prevent a duplicate request from resetting a sent event.
    const event = {
      event_id: clientRequestId,
      external_event_id: body.event_id || null,
      event_type: "restaurant.order.created",
      type: "restaurant.order.created",
      tenant_id: restaurantId,
      business_id: restaurantId,
      restaurant_id: restaurantId,
      entity_id: String(orderId),
      payload_version: "1.0",
      idempotency_key: clientRequestId,
      source: "restaurant_saas",
      destination: "crm",
      timestamp: new Date().toISOString(),
      order_id: orderId,
      order,
      customer: payload.customer || null,
    }

    const { data: existingEvent, error: eventLookupError } = await supabaseCloudAdmin
      .from("anaira_crm_event_contracts")
      .select("id,status,attempts,next_retry_at")
      .eq("restaurant_id", restaurantId)
      .eq("event_id", event.event_id)
      .maybeSingle()
    if (eventLookupError) throw eventLookupError

    let eventContract = existingEvent
    let inserted = false
    if (!eventContract) {
      const { data: insertedEvent, error: insertError } = await supabaseCloudAdmin
        .from("anaira_crm_event_contracts")
        .insert({
          restaurant_id: restaurantId,
          event_id: event.event_id,
          event_type: event.event_type,
          payload_version: event.payload_version,
          idempotency_key: event.idempotency_key,
          source: event.source,
          destination: event.destination,
          entity_id: event.entity_id,
          payload: event,
          status: "pending",
          next_retry_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .select("id,status,attempts,next_retry_at")
        .single()
      if (insertError?.code === "23505") {
        const { data: racedEvent, error: raceLookupError } = await supabaseCloudAdmin
          .from("anaira_crm_event_contracts")
          .select("id,status,attempts,next_retry_at")
          .eq("restaurant_id", restaurantId)
          .eq("event_id", event.event_id)
          .maybeSingle()
        if (raceLookupError) throw raceLookupError
        eventContract = racedEvent
      } else if (insertError) {
        await supabaseCloudAdmin
          .from("anaira_crm_connections")
          .update({
            last_event_at: new Date().toISOString(),
            last_event_status: "queue_failed",
            last_error: String(insertError.message || "CRM event queue failed").slice(0, 1000),
          })
          .eq("id", connection.id)
        return NextResponse.json({
          ok: true,
          order,
          event_id: event.event_id,
          crm_sync_status: "queue_failed",
          warning: "Order was created, but the CRM event could not be queued.",
        })
      } else {
        eventContract = insertedEvent
        inserted = true
      }
    }

    if (!eventContract) throw new Error("CRM event could not be loaded after insert")

    // Only the request that inserted the outbox row sends immediately. All
    // duplicate requests leave the existing event lifecycle untouched.
    if (!inserted) {
      return NextResponse.json({
        ok: true,
        duplicate: Boolean(order.duplicate),
        order,
        event_id: event.event_id,
        crm_sync_status: eventContract.status,
        retry_at: eventContract.next_retry_at,
      })
    }

    const attemptAt = new Date().toISOString()
    const { data: claimed, error: claimError } = await supabaseCloudAdmin
      .from("anaira_crm_event_contracts")
      .update({
        status: "processing",
        attempts: 1,
        processing_started_at: attemptAt,
        last_attempt_at: attemptAt,
        updated_at: attemptAt,
      })
      .eq("id", eventContract.id)
      .eq("restaurant_id", restaurantId)
      .eq("status", "pending")
      .select("id")
      .maybeSingle()
    if (claimError) throw claimError
    if (!claimed) {
      return NextResponse.json({
        ok: true,
        order,
        event_id: event.event_id,
        crm_sync_status: "queued",
      })
    }

    try {
      const response = await fetch(
        `${String(connection.crm_base_url).replace(/\/+$/, "")}/api/integrations/restaurant/events`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-anaira-crm-key": open(connection.crm_api_key),
            "x-anaira-event-id": event.event_id,
            "x-anaira-idempotency-key": event.idempotency_key,
          },
          body: JSON.stringify(event),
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
          attempts: 1,
          last_error: null,
          next_retry_at: null,
          processing_started_at: null,
          sent_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", eventContract.id)
        .eq("restaurant_id", restaurantId)
        .eq("status", "processing")
      if (sentError) throw sentError

      await supabaseCloudAdmin
        .from("anaira_crm_connections")
        .update({
          last_sync_at: new Date().toISOString(),
          last_event_at: new Date().toISOString(),
          last_event_status: "sent",
          last_error: null,
        })
        .eq("id", connection.id)

      return NextResponse.json({
        ok: true,
        duplicate: Boolean(order.duplicate),
        order,
        event_id: event.event_id,
        crm_sync_status: "sent",
      })
    } catch (error) {
      const message = String(error?.message || "CRM webhook failed").slice(0, 1000)
      const retryAt = new Date(Date.now() + 30000).toISOString()
      const { error: failureError } = await supabaseCloudAdmin
        .from("anaira_crm_event_contracts")
        .update({
          status: "failed",
          attempts: 1,
          last_error: message,
          next_retry_at: retryAt,
          processing_started_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", eventContract.id)
        .eq("restaurant_id", restaurantId)
        .eq("status", "processing")
      if (failureError) console.error("CRM EVENT FAILURE STATE:", failureError)

      await supabaseCloudAdmin
        .from("anaira_crm_connections")
        .update({
          last_event_at: new Date().toISOString(),
          last_event_status: "failed",
          last_error: message,
        })
        .eq("id", connection.id)

      return NextResponse.json({
        ok: true,
        order,
        event_id: event.event_id,
        crm_sync_status: "failed",
        retry_at: retryAt,
      })
    }
  } catch (error) {
    const message = error?.message || "CRM bridge request failed"
    const status = /integration key|invalid integration key/i.test(message) ? 401 : 400
    return NextResponse.json({ ok: false, error: message }, { status })
  }
}
