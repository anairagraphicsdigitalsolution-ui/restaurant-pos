import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { requireApiUser } from "@/lib/serverAuth"
import { resolveRestaurantForUser } from "@/lib/restaurantResolver"
import { requireStaffPermission } from "@/lib/serverStaffPermissions"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

function dateKeyInIndia(value) {
  if (!value) return ""
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ""
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d)
}
function todayIndiaKey() { return dateKeyInIndia(new Date()) }
function indiaDayStartIso(offsetDays = 0) {
  const now = new Date()
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now)
  const y = Number(parts.find(p => p.type === "year")?.value)
  const m = Number(parts.find(p => p.type === "month")?.value)
  const d = Number(parts.find(p => p.type === "day")?.value)
  const base = new Date(Date.UTC(y, m - 1, d - offsetDays, 0, 0, 0))
  return new Date(base.getTime() - 330 * 60 * 1000).toISOString()
}

function summarizeOrders(rows, todayKey) {
  const cancelledStatuses = new Set(["cancelled", "canceled", "void", "voided", "refunded"])
  const valid = (rows || []).filter(o => !cancelledStatuses.has(String(o.status || "").toLowerCase()))
  const todaySales = valid.reduce((sum, o) => sum + Number(o.total_amount || 0), 0)
  const pendingOrders = valid.filter(o => ["pending", "new"].includes(String(o.status || "").toLowerCase())).length
  const preparingOrders = valid.filter(o => ["preparing", "in_kitchen", "in-kitchen"].includes(String(o.status || "").toLowerCase())).length
  const readyOrders = valid.filter(o => String(o.status || "").toLowerCase() === "ready").length
  const completedOrders = valid.filter(o => ["done", "completed", "served", "paid"].includes(String(o.status || "").toLowerCase())).length
  const orderTypeMap = new Map()
  valid.forEach(order => {
    const rawType = String(order.source_type || order.source_label || "Other").trim()
    const key = rawType || "Other"
    const current = orderTypeMap.get(key) || { label: key, orders: 0, sales: 0 }
    current.orders += 1
    current.sales += Number(order.total_amount || 0)
    orderTypeMap.set(key, current)
  })
  return {
    todayKey,
    todayOrderCount: valid.length,
    todaySales,
    averageBill: valid.length ? todaySales / valid.length : 0,
    pendingOrders,
    preparingOrders,
    readyOrders,
    completedOrders,
    orderTypeBreakdown: Array.from(orderTypeMap.values()).sort((a, b) => b.sales - a.sales).slice(0, 4),
  }
}

export async function GET(req) {
  try {
    const user = await requireApiUser(req)
    const resolved = await resolveRestaurantForUser(user)
    const rid = resolved.restaurantId
    if (!rid) return Response.json({ success: false, error: "No restaurant is linked to this account" }, { status: 403 })
    await requireStaffPermission(user, rid, "reports")

    const todayKey = todayIndiaKey()
    const dayStart = indiaDayStartIso(0)
    const tomorrowStart = indiaDayStartIso(-1)

    // Use a database-side aggregate for all today's order metrics and fetch
    // only the seven rows actually rendered by the dashboard activity list.
    // The fallback preserves compatibility until the additive migration is applied.
    const [restaurantRes, outletContextRes, recentOrdersRes, metricsRes, itemsRes, offersRes, customersRes, reservationsRes, tablesRes] = await Promise.all([
      supabaseCloudAdmin.from("restaurants").select("id,name,logo").eq("id", rid).single(),
      supabaseCloudAdmin.from("enterprise_outlets").select("outlet_code,outlet_name,enterprise_id").eq("restaurant_id", rid).eq("is_active", true).limit(1).maybeSingle(),
      supabaseCloudAdmin.from("orders")
        .select("id,source_type,source_label,status,total_amount,subtotal,payment_status,created_at,billed_at,customer_id")
        .eq("restaurant_id", rid)
        .gte("created_at", dayStart)
        .lt("created_at", tomorrowStart)
        .order("created_at", { ascending: false })
        .limit(7),
      supabaseCloudAdmin.rpc("get_dashboard_overview_metrics", {
        p_restaurant_id: rid,
        p_start: dayStart,
        p_end: tomorrowStart,
      }),
      supabaseCloudAdmin.from("menu_items").select("id,name,price,image,category").eq("restaurant_id", rid).order("name").limit(250),
      supabaseCloudAdmin.from("offers").select("id,title,discount,valid_till,created_at").eq("restaurant_id", rid).eq("active", true).order("created_at", { ascending: false }).limit(50),
      supabaseCloudAdmin.from("customers").select("id", { count: "exact", head: true }).eq("restaurant_id", rid),
      supabaseCloudAdmin.from("reservations").select("id,name,phone,guests,date,time,status,table_id,created_at").eq("restaurant_id", rid).eq("date", todayKey).order("time", { ascending: true }).limit(100),
      supabaseCloudAdmin.from("tables").select("id,table_number,seats").eq("restaurant_id", rid).order("table_number").limit(200),
    ])

    let metrics = metricsRes.data && typeof metricsRes.data === "object" ? metricsRes.data : null
    let fallbackOrders = null
    if (metricsRes.error || !metrics) {
      // Backward-compatible path: retain exact historical totals if the new
      // aggregate RPC has not yet been deployed in this Supabase project.
      const fallbackRes = await supabaseCloudAdmin.from("orders")
        .select("source_type,source_label,status,total_amount,created_at")
        .eq("restaurant_id", rid)
        .gte("created_at", dayStart)
        .lt("created_at", tomorrowStart)
      fallbackOrders = fallbackRes.data || []
      metrics = summarizeOrders(fallbackOrders, todayKey)
    }

    const errors = {
      restaurant: restaurantRes.error?.message || null,
      outlet_context: outletContextRes.error?.message || null,
      orders: recentOrdersRes.error?.message || null,
      dashboard_metrics: metricsRes.error?.message || null,
      menu_items: itemsRes.error?.message || null,
      offers: offersRes.error?.message || null,
      customers: customersRes.error?.message || null,
      reservations: reservationsRes.error?.message || null,
      tables: tablesRes.error?.message || null,
    }

    let topSelling = Array.isArray(metrics.topSelling) ? metrics.topSelling : null
    if (!topSelling) {
      // Older deployments without the new aggregate function keep using the
      // established top-items RPC until the migration is applied.
      const topRpc = await supabaseCloudAdmin.rpc("get_dashboard_top_items", {
        p_restaurant_id: rid,
        p_start: dayStart,
        p_end: tomorrowStart,
        p_limit: 6,
      })
      topSelling = !topRpc.error ? (topRpc.data || []) : []
      if (topRpc.error) errors.top_items = topRpc.error.message
    }

    const todaySales = Number(metrics.todaySales || 0)
    const todayOrderCount = Number(metrics.todayOrderCount || 0)
    const salesToday = [{ day_key: todayKey, label: "Today", total_sales: todaySales, order_count: todayOrderCount }]

    return Response.json({
      success: true,
      restaurant_id: rid,
      role: resolvedRole,
      restaurant: restaurantRes.data || null,
      outlet_context: outletContextRes.data || null,
      orders: recentOrdersRes.data || [],
      items: itemsRes.data || [],
      offers: offersRes.data || [],
      customers: [],
      reservations: reservationsRes.data || [],
      tables: tablesRes.data || [],
      orderItems: [],
      topSelling,
      salesDays: salesToday,
      summary: {
        todayKey,
        todayOrderCount,
        todaySales,
        averageBill: Number(metrics.averageBill ?? (todayOrderCount ? todaySales / todayOrderCount : 0)),
        customerCount: Number(customersRes.count || 0),
        todayReservationCount: (reservationsRes.data || []).length,
        pendingOrders: Number(metrics.pendingOrders || 0),
        preparingOrders: Number(metrics.preparingOrders || 0),
        readyOrders: Number(metrics.readyOrders || 0),
        completedOrders: Number(metrics.completedOrders || 0),
        orderTypeBreakdown: Array.isArray(metrics.orderTypeBreakdown) ? metrics.orderTypeBreakdown : [],
        metricsSource: fallbackOrders ? "compatibility-fallback" : "database-aggregate",
      },
      errors,
    })
  } catch (error) {
    const message = error?.message || "Dashboard data unavailable"
    const lower = String(message).toLowerCase()
    const status = /permission required|access denied|not authorized/i.test(lower)
      ? 403
      : lower.includes("authentication required") || lower.includes("invalid or expired session")
        ? 401
      : lower.includes("timed out") || lower.includes("timeout") || lower.includes("fetch failed")
        ? 503
        : 500
    console.error("DASHBOARD OVERVIEW ERROR:", message)
    return Response.json({ success: false, error: message }, { status })
  }
}
