import { NextResponse } from "next/server"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { rateLimit, rateLimitResponse } from "@/lib/publicRateLimit"

export const runtime = "nodejs"
const HEARTBEAT_INTERVAL_MS = 60_000

async function getDisplay(code) {
  const { data, error } = await supabaseCloudAdmin.from("p2_4_customer_displays")
    .select("id,restaurant_id,name,status,config,branding,last_seen_at")
    .eq("display_code", String(code || "").trim().toUpperCase())
    .eq("status", "active")
    .maybeSingle()
  if (error) throw Object.assign(new Error(error.message || "Display lookup failed"), { status: 503 })
  if (!data) throw Object.assign(new Error("Customer Display is OFF or not found"), { status: 404 })

  // Enforce the restaurant-level master switch on the public display endpoint too.
  const { data: plugin, error: pluginError } = await supabaseCloudAdmin.from("restaurant_plugins")
    .select("enabled,config").eq("restaurant_id", data.restaurant_id).eq("plugin_code", "p2-customer-display")
    .eq("enabled", true).limit(1).maybeSingle()
  if (pluginError) throw Object.assign(new Error(pluginError.message || "Display setting lookup failed"), { status: 503 })
  if (plugin?.config?.customer_display_enabled !== true) {
    throw Object.assign(new Error("Customer Display master switch is OFF"), { status: 404 })
  }

  const lastSeen = data.last_seen_at ? new Date(data.last_seen_at).getTime() : 0
  if (!lastSeen || Date.now() - lastSeen >= HEARTBEAT_INTERVAL_MS) {
    const now = new Date().toISOString()
    const { error: heartbeatError } = await supabaseCloudAdmin.from("p2_4_customer_displays")
      .update({ last_seen_at: now }).eq("id", data.id).eq("status", "active")
    if (heartbeatError) throw Object.assign(new Error(heartbeatError.message || "Display heartbeat failed"), { status: 503 })
    data.last_seen_at = now
  }
  return data
}

export async function GET(req) {
  const limit = rateLimit(req, "customer-display-read", 180)
  if (!limit.ok) return rateLimitResponse(limit)
  try {
    const query = new URL(req.url).searchParams
    const display = await getDisplay(query.get("display_code"))
    const [{ data: session }, { data: paymentAccount }, { data: paymentPlugin }, { data: restaurant }] = await Promise.all([
      supabaseCloudAdmin.from("p2_4_display_sessions").select("state,status,updated_at")
        .eq("display_id", display.id).order("updated_at", { ascending: false }).limit(1).maybeSingle(),
      supabaseCloudAdmin.from("restaurant_payment_accounts").select("active,settings")
        .eq("restaurant_id", display.restaurant_id).eq("provider", "payment-accounts")
        .order("updated_at", { ascending: false }).limit(1).maybeSingle(),
      supabaseCloudAdmin.from("restaurant_plugins").select("enabled")
        .eq("restaurant_id", display.restaurant_id).eq("plugin_code", "payment-accounts").maybeSingle(),
      supabaseCloudAdmin.from("restaurants").select("name").eq("id", display.restaurant_id).maybeSingle(),
    ])
    const config = paymentAccount?.settings || {}
    const payment_config = {
      manual_enabled: paymentAccount?.active === true && paymentPlugin?.enabled === true && Boolean(config.upi_id || config.manual_qr_image_url),
      upi_id: config.upi_id || "",
      manual_qr_image_url: config.manual_qr_image_url || "",
      merchant_name: config.merchant_name || restaurant?.name || "Restaurant",
    }
    return NextResponse.json({ success: true, display, payment_config, state: session?.state || {}, status: session?.status || "idle", updated_at: session?.updated_at || null })
  } catch (error) {
    return NextResponse.json({ success: false, error: error?.message || "Display unavailable" }, { status: error?.status || 503 })
  }
}

export async function POST(req) {
  const limit = rateLimit(req, "customer-display-write", 120)
  if (!limit.ok) return rateLimitResponse(limit)
  try {
    const body = await req.json()
    const display = await getDisplay(body.display_code)
    const sessionKey = String(body.session_key || "").trim()
    if (!sessionKey) throw new Error("Session key required")
    const state = body.state && typeof body.state === "object" ? body.state : {}
    const status = String(body.status || "active")
    if (!["active", "payment", "success", "thank_you", "idle"].includes(status)) throw new Error("Invalid display status")
    const { data, error } = await supabaseCloudAdmin.rpc("p2_4_publish_display_state", {
      p_restaurant_id: display.restaurant_id,
      p_display_id: display.id,
      p_session_key: sessionKey,
      p_state: state,
      p_status: status,
    })
    if (error) throw error
    return NextResponse.json({ success: true, ...data })
  } catch (error) {
    return NextResponse.json({ success: false, error: error?.message || "Unable to publish display state" }, { status: 400 })
  }
}
