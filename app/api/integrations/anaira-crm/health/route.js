import { NextResponse } from "next/server"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { requireApiUser } from "@/lib/serverAuth"
import { resolveRestaurantForUser } from "@/lib/restaurantResolver"

export const runtime = "nodejs"

export async function GET(req) {
  const started = Date.now()
  try {
    const user = await requireApiUser(req)
    const { restaurantId, role } = await resolveRestaurantForUser(user)
    if (!restaurantId) {
      return NextResponse.json({ ok: false, status: "failed", error: "Restaurant profile not found" }, { status: 403 })
    }
    if (!["admin", "super_admin"].includes(String(role || user.role || "").toLowerCase())) {
      return NextResponse.json({ ok: false, status: "failed", error: "Admin access required" }, { status: 403 })
    }

    const { data: connection, error } = await supabaseCloudAdmin
      .from("anaira_crm_connections")
      .select("id,status,last_sync_at,last_error,last_event_at,last_event_status,connection_version")
      .eq("restaurant_id", restaurantId)
      .is("revoked_at", null)
      .maybeSingle()
    if (error) throw error
    if (!connection) {
      return NextResponse.json({
        ok: true,
        status: "disconnected",
        latency_ms: Date.now() - started,
      })
    }

    return NextResponse.json({
      ok: connection.status === "connected",
      status: connection.status,
      latency_ms: Date.now() - started,
      connection_version: connection.connection_version,
      last_sync_at: connection.last_sync_at,
      last_event_at: connection.last_event_at,
      last_event_status: connection.last_event_status,
      last_error: connection.last_error,
    })
  } catch (error) {
    return NextResponse.json({
      ok: false,
      status: "failed",
      latency_ms: Date.now() - started,
      error: error?.message || "CRM health check failed",
    }, { status: 500 })
  }
}
