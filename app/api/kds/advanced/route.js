import { NextResponse } from "next/server"
import { requireApiUser } from "@/lib/serverAuth"
import { resolveRestaurantForUser } from "@/lib/restaurantAccess"
import { createClient } from "@/lib/supabase/server"
import { requireStaffPermission } from "@/lib/serverStaffPermissions"

export const runtime = "nodejs"

function errorResponse(error, fallback) {
  const message = error?.message || fallback
  const status = /permission required|access denied|not authorized/i.test(message) ? 403
    : /authentication|session|token/i.test(message) ? 401
      : 400
  return NextResponse.json({ success: false, error: message }, { status })
}

export async function GET(request) {
  try {
    const user = await requireApiUser(request)
    const restaurantId = await resolveRestaurantForUser(user)
    if (!restaurantId) {
      return NextResponse.json({ success: false, error: "Restaurant not found" }, { status: 403 })
    }
    await requireStaffPermission(user, restaurantId, "kitchen")

    const supabase = createClient()
    const { data, error } = await supabase
      .from("kds_tickets")
      .select("*,kitchen_stations(name)")
      .eq("restaurant_id", restaurantId)
      .in("status", ["new", "accepted", "preparing", "ready"])
      .order("priority", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(200)

    if (error) throw error
    return NextResponse.json({
      success: true,
      tickets: (data || []).map(ticket => ({
        ...ticket,
        station_name: ticket.kitchen_stations?.name || null,
        kitchen_stations: undefined,
      })),
    })
  } catch (error) {
    return errorResponse(error, "KDS error")
  }
}

export async function POST(request) {
  try {
    const user = await requireApiUser(request)
    const restaurantId = await resolveRestaurantForUser(user)
    if (!restaurantId) {
      return NextResponse.json({ success: false, error: "Restaurant not found" }, { status: 403 })
    }
    await requireStaffPermission(user, restaurantId, "kitchen")

    const body = await request.json().catch(() => ({}))
    const ticketId = String(body?.ticket_id || "").trim()
    const allowedStatuses = new Set(["new", "accepted", "preparing", "ready", "served", "cancelled"])
    const status = String(body?.status || "").trim().toLowerCase()
    if (!ticketId || ticketId.length > 80 || !allowedStatuses.has(status)) {
      return NextResponse.json({ success: false, error: "Invalid KDS update" }, { status: 400 })
    }

    const supabase = createClient()
    const { data, error } = await supabase.rpc("p1_5_update_kds_ticket", {
      p_restaurant_id: restaurantId,
      p_ticket_id: ticketId,
      p_status: status,
      p_station_id: body?.station_id || null,
      p_priority: body?.priority || null,
    })
    if (error) throw error
    return NextResponse.json({ success: true, data })
  } catch (error) {
    return errorResponse(error, "KDS update failed")
  }
}
