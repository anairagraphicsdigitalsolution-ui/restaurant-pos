import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { requireApiUser } from "@/lib/serverAuth"
import { requireStaffPermission } from "@/lib/serverStaffPermissions"
import { resolveRestaurantForUser } from "@/lib/restaurantResolver"

export const runtime = "nodejs"

export async function POST(req) {
  try {
    const user = await requireApiUser(req)
    const resolved = await resolveRestaurantForUser(user)
    const restaurantId = resolved.restaurantId
    if (!restaurantId) return Response.json({ success: false, error: "Restaurant not found" }, { status: 403 })
    await requireStaffPermission(user, restaurantId, "inventory")
    const body = await req.json()

    const inventoryId = String(body?.inventory_id || "").trim()
    const delta = Number(body?.delta)
    const reason = typeof body?.reason === "string" ? body.reason.slice(0, 500) : "Manual adjustment"

    if (!inventoryId || inventoryId.length > 80 || !Number.isSafeInteger(delta) || delta === 0 || Math.abs(delta) > 1000000) {
      return Response.json({ success: false, error: "Invalid inventory adjustment" }, { status: 400 })
    }

    const { data, error } = await supabaseCloudAdmin.rpc("stage3_adjust_inventory", {
      p_actor_id: user.id,
      p_inventory_id: inventoryId,
      p_delta: delta,
      p_reason: reason
    })

    if (error) {
      return Response.json({ success: false, error: error.message }, { status: 400 })
    }

    return Response.json({ success: true, inventory: data })
  } catch (error) {
    const message = error.message || "Inventory update failed"
    const status = /permission required|access denied|not authorized/i.test(message) ? 403 : /authentication|session|token/i.test(message) ? 401 : 400
    return Response.json({ success: false, error: message }, { status })
  }
}
