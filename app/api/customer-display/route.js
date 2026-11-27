import { requireFeature } from "@/lib/featureGateServer"
import { NextResponse } from "next/server"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { requireApiUser } from "@/lib/serverAuth"
import { resolveRestaurantForUser } from "@/lib/restaurantResolver"
import { requireStaffPermission } from "@/lib/serverStaffPermissions"

export const runtime = "nodejs"
const DISPLAY_PLUGIN = "p2-customer-display"

async function getAuthorizedRestaurant(req) {
  const user = await requireApiUser(req)
  const resolved = await resolveRestaurantForUser(user)
  if (!resolved.restaurantId) throw new Error("Restaurant not found")
  await requireFeature(resolved.restaurantId, DISPLAY_PLUGIN)
  await requireStaffPermission(user, resolved.restaurantId, "orders")
  return resolved.restaurantId
}

async function getMasterPlugin(restaurantId) {
  const { data, error } = await supabaseCloudAdmin.from("restaurant_plugins")
    .select("id,config").eq("restaurant_id", restaurantId).eq("plugin_code", DISPLAY_PLUGIN)
    .eq("enabled", true).limit(1).maybeSingle()
  if (error) throw error
  if (!data) throw new Error("Customer Display plugin is not enabled by Super Admin")
  return data
}

export async function GET(req) {
  try {
    const restaurantId = await getAuthorizedRestaurant(req)
    const [displayResult, plugin] = await Promise.all([
      supabaseCloudAdmin.from("p2_4_customer_displays").select("*")
        .eq("restaurant_id", restaurantId).order("created_at", { ascending: true }),
      getMasterPlugin(restaurantId),
    ])
    if (displayResult.error) throw displayResult.error
    return NextResponse.json({
      success: true,
      displays: displayResult.data || [],
      feature_enabled: plugin.config?.customer_display_enabled === true,
    })
  } catch (error) {
    return NextResponse.json({ success: false, error: error?.message || "Unable to load displays" }, { status: 403 })
  }
}

export async function POST(req) {
  try {
    const restaurantId = await getAuthorizedRestaurant(req)
    const body = await req.json()
    const action = String(body.action || "")

    if (action === "set_feature_enabled") {
      if (typeof body.enabled !== "boolean") throw new Error("Feature state must be ON or OFF")
      const plugin = await getMasterPlugin(restaurantId)
      // Fail closed: disable all registered screens before persisting the master OFF state.
      if (!body.enabled) {
        const { error: displayError } = await supabaseCloudAdmin.from("p2_4_customer_displays")
          .update({ status: "inactive", updated_at: new Date().toISOString() })
          .eq("restaurant_id", restaurantId)
        if (displayError) throw displayError
      }
      const config = { ...(plugin.config && typeof plugin.config === "object" ? plugin.config : {}), customer_display_enabled: body.enabled }
      const { error } = await supabaseCloudAdmin.from("restaurant_plugins").update({ config }).eq("id", plugin.id)
      if (error) throw error
      return NextResponse.json({ success: true, feature_enabled: body.enabled })
    }

    if (action === "create") {
      const code = String(body.display_code || crypto.randomUUID()).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12)
      const { data, error } = await supabaseCloudAdmin.from("p2_4_customer_displays").insert({
        restaurant_id: restaurantId,
        display_code: code,
        name: String(body.name || "Customer Display").trim().slice(0, 80),
        device_id: body.device_id || null,
        status: "inactive",
        config: body.config || {},
        branding: body.branding || {},
      }).select().single()
      if (error) throw error
      return NextResponse.json({ success: true, display: data })
    }

    if (action === "update") {
      const id = String(body.id || "").trim()
      const status = String(body.status || "")
      if (!id) throw new Error("Display ID is required")
      if (!["active", "inactive"].includes(status)) throw new Error("Display status must be active (ON) or inactive (OFF)")
      if (status === "active") {
        const plugin = await getMasterPlugin(restaurantId)
        if (plugin.config?.customer_display_enabled !== true) throw new Error("Turn the Customer Display master switch ON first")
      }
      const { data, error } = await supabaseCloudAdmin.from("p2_4_customer_displays").update({
        name: String(body.name || "Customer Display").trim().slice(0, 80),
        status,
        config: body.config || {},
        branding: body.branding || {},
        updated_at: new Date().toISOString(),
      }).eq("id", id).eq("restaurant_id", restaurantId).select().single()
      if (error) throw error
      return NextResponse.json({ success: true, display: data })
    }

    throw new Error("Unsupported action")
  } catch (error) {
    return NextResponse.json({ success: false, error: error?.message || "Customer Display request failed" }, { status: 400 })
  }
}
