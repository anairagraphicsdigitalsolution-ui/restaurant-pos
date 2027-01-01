import { NextResponse } from "next/server"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { requireApiUser } from "@/lib/serverAuth"
import { resolveRestaurantForUser } from "@/lib/restaurantResolver"

export const runtime = "nodejs"

export async function POST(request) {
  try {
    const user = await requireApiUser(request)
    const body = await request.json().catch(() => ({}))
    const tableNumber = Number(body?.table_number)
    const requestedFloor = String(body?.floor || "").trim()

    if (!Number.isSafeInteger(tableNumber) || tableNumber < 1 || tableNumber > 10000) {
      return NextResponse.json({ success: false, error: "Enter a valid table number." }, { status: 400 })
    }

    const resolved = await resolveRestaurantForUser(user)
    const role = String(resolved.role || user.role || "").toLowerCase()
    if (!["admin", "super_admin"].includes(role)) {
      return NextResponse.json({ success: false, error: "Admin access required" }, { status: 403 })
    }

    // Super Admin may explicitly choose a tenant; ordinary Admins can only use
    // the canonical profile/app-metadata/owner link returned by the resolver.
    const restaurantId = role === "super_admin"
      ? String(body?.restaurant_id || user.app_metadata?.restaurant_id || user.user_metadata?.restaurant_id || "").trim()
      : resolved.restaurantId
    if (!restaurantId) {
      return NextResponse.json({ success: false, error: "Restaurant not linked to this account." }, { status: 403 })
    }

    const { data: restaurant, error: restaurantError } = await supabaseCloudAdmin
      .from("restaurants")
      .select("id")
      .eq("id", restaurantId)
      .maybeSingle()
    if (restaurantError) throw restaurantError
    if (!restaurant) {
      return NextResponse.json({ success: false, error: "Restaurant not found." }, { status: 404 })
    }

    const { data: floorRows, error: floorsError } = await supabaseCloudAdmin
      .from("floors")
      .select("id,name")
      .eq("restaurant_id", restaurantId)
      .eq("active", true)
      .order("display_order", { ascending: true })
      .limit(1)
    if (floorsError) throw floorsError

    let floor = requestedFloor || floorRows?.[0]?.name || "Ground Floor"
    const { data: validFloor, error: validFloorError } = await supabaseCloudAdmin
      .from("floors")
      .select("id,name")
      .eq("restaurant_id", restaurantId)
      .eq("active", true)
      .ilike("name", floor)
      .limit(1)
      .maybeSingle()
    if (validFloorError) throw validFloorError
    if (floorRows?.length && !validFloor) {
      return NextResponse.json({ success: false, error: "Selected floor is not available." }, { status: 400 })
    }
    if (validFloor) floor = validFloor.name

    const { data: existing, error: existingError } = await supabaseCloudAdmin
      .from("tables")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("table_number", tableNumber)
      .limit(1)
      .maybeSingle()
    if (existingError) throw existingError
    if (existing) {
      return NextResponse.json({ success: false, error: "Table Number already exists." }, { status: 409 })
    }

    const { data, error } = await supabaseCloudAdmin
      .from("tables")
      .insert({ table_number: tableNumber, restaurant_id: restaurantId, floor })
      .select("*")
      .single()
    if (error) throw error

    return NextResponse.json({ success: true, data })
  } catch (error) {
    console.error("ADD TABLE ERROR:", error)
    const message = error?.message || "Unable to add table"
    const status = /access denied|not authorized|admin access/i.test(message) ? 403 : 400
    return NextResponse.json({ success: false, error: message }, { status })
  }
}
