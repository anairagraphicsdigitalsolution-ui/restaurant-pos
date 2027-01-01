import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { requireApiUser } from "@/lib/serverAuth"
import { TERMINAL_STATUSES } from "@/lib/orderEngine"
import { requireStaffPermission } from "@/lib/serverStaffPermissions"

export const runtime = "nodejs"

export async function GET(req) {
  try {
    const user = await requireApiUser(req)

    // requireApiUser already validates the Cloud token and resolves the canonical
    // profile role + restaurant_id. Do not issue a second identical profile query.
    const metadataRestaurantId = user.user_metadata?.restaurant_id || null
    const rid = user.role === "super_admin" ? (user.restaurant_id || metadataRestaurantId) : user.restaurant_id

    if (!rid) {
      return Response.json(
        { success: false, error: "Restaurant not found for user" },
        { status: 403 }
      )
    }

    await requireStaffPermission(user, rid, "kitchen")

    if (user.role !== "super_admin" && String(user.restaurant_id || "") !== String(rid)) {
      return Response.json({ success: false, error: "Restaurant access denied" }, { status: 403 })
    }
    await requireStaffPermission(user, rid, "kitchen")

    // KDS only needs live orders plus a small recent history. Loading every
    // historical order on every realtime refresh makes the kitchen slower as
    // the restaurant grows. Keep the old endpoint/response contract intact.
    const terminalList = Array.from(TERMINAL_STATUSES)
    const [{ data: liveOrders, error: liveError }, { data: historyOrders, error: historyError }] = await Promise.all([
      supabaseCloudAdmin
        .from("orders")
        .select("*")
        .eq("restaurant_id", rid)
        .not("status", "in", `(${terminalList.join(",")})`)
        .order("created_at", { ascending: false })
        .limit(200),
      supabaseCloudAdmin
        .from("orders")
        .select("*")
        .eq("restaurant_id", rid)
        .in("status", terminalList)
        .order("created_at", { ascending: false })
        .limit(50)
    ])

    if (liveError || historyError) {
      return Response.json(
        { success: false, error: (liveError || historyError).message },
        { status: 400 }
      )
    }

    const orders = [...(liveOrders || []), ...(historyOrders || [])]

    const orderIds = (orders || []).map(order => order.id).filter(Boolean)

    const [
      { data: tables },
      { data: rooms },
      { data: orderItems },
      { data: menuItems }
    ] = await Promise.all([
      supabaseCloudAdmin
        .from("tables")
        .select("id,table_number")
        .eq("restaurant_id", rid),
      supabaseCloudAdmin
        .from("rooms")
        .select("id,room_number")
        .eq("restaurant_id", rid),
      orderIds.length
        ? supabaseCloudAdmin
            .from("order_items")
            .select("*")
            .in("order_id", orderIds)
        : Promise.resolve({ data: [] }),
      supabaseCloudAdmin
        .from("menu_items")
        .select("id,name")
        .eq("restaurant_id", rid)
    ])

    const tableMap = Object.fromEntries((tables || []).map(t => [t.id, t.table_number]))
    const roomMap = Object.fromEntries((rooms || []).map(r => [r.id, r.room_number]))
    const menuMap = Object.fromEntries((menuItems || []).map(m => [m.id, m.name]))

    // Group order items once. Filtering the complete item array for every
    // order made this endpoint O(orders × items), which becomes expensive on
    // busy kitchens and after each realtime refresh.
    const itemsByOrder = new Map()
    for (const item of orderItems || []) {
      if (!item.order_id) continue
      const bucket = itemsByOrder.get(item.order_id)
      if (bucket) bucket.push(item)
      else itemsByOrder.set(item.order_id, [item])
    }

    const result = (orders || []).map(order => {
      const items = (itemsByOrder.get(order.id) || [])
        .map(item => ({
          ...item,
          name: item.item_name || menuMap[item.item_id] || "Item"
        }))

      let display = order.source_label || "Order"

      if (!order.source_label) {
        if (order.source_type === "table") {
          display = `🪑 Table ${tableMap[order.source_id] || order.source_id || "—"}`
        } else if (order.source_type === "room") {
          display = `🏨 Room ${roomMap[order.source_id] || order.source_id || "—"}`
        } else if (order.source_type === "delivery") {
          display = "🛵 Delivery"
        } else if (order.source_type === "takeaway") {
          display = "🥡 Takeaway"
        } else {
          display = "🧾 Order"
        }
      }

      return { ...order, display, items }
    })

    return Response.json({ success: true, orders: result })
  } catch (error) {
    return Response.json(
      { success: false, error: error?.message || "Unable to load kitchen orders" },
      { status: /access denied|permission/i.test(error?.message || "") ? 403 : 401 }
    )
  }
}
