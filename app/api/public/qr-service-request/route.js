import crypto from "crypto"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { rateLimit, rateLimitResponse, rejectOversizedRequest } from "@/lib/publicRateLimit"

export const runtime = "nodejs"

const hash = value => crypto.createHash("sha256").update(String(value)).digest("hex")

export async function POST(req) {
  const oversized = rejectOversizedRequest(req, 16 * 1024)
  if (oversized) return oversized
  const limit = rateLimit(req, "public-qr-service-request", 30)
  if (!limit.ok) return rateLimitResponse(limit)

  try {
    const body = await req.json().catch(() => ({}))
    const token = String(body?.session_token || "").trim()
    const type = String(body?.request_type || "").trim().toLowerCase()
    const orderId = String(body?.order_id || "").trim()
    const note = String(body?.note || "").trim().slice(0, 300)

    if (!token || token.length > 180 || !["waiter", "bill"].includes(type)) {
      return Response.json({ success: false, error: "Invalid service request" }, { status: 400 })
    }
    if (orderId.length > 80) {
      return Response.json({ success: false, error: "Invalid order reference" }, { status: 400 })
    }

    const { data: session, error: sessionError } = await supabaseCloudAdmin
      .from("qr_guest_sessions")
      .select("id,restaurant_id,source_type,source_id")
      .eq("token_hash", hash(token))
      .gt("expires_at", new Date().toISOString())
      .maybeSingle()
    if (sessionError) throw sessionError
    if (!session || !["table", "room"].includes(session.source_type) || !session.source_id) {
      return Response.json({ success: false, error: "QR session expired or invalid. Please scan again." }, { status: 403 })
    }

    let order = null
    if (orderId) {
      const { data, error } = await supabaseCloudAdmin
        .from("orders")
        .select("id")
        .eq("id", orderId)
        .eq("restaurant_id", session.restaurant_id)
        .eq("source_type", session.source_type)
        .eq("source_id", session.source_id)
        .eq("qr_session_id", session.id)
        .maybeSingle()
      if (error) throw error
      if (!data) {
        return Response.json({ success: false, error: "Order does not belong to this QR session" }, { status: 403 })
      }
      order = data
    }

    const callType = type === "bill" ? "bill_request" : "waiter"
    let existingQuery = supabaseCloudAdmin
      .from("restaurant_service_calls")
      .select("id,status")
      .eq("restaurant_id", session.restaurant_id)
      .eq("call_type", callType)
      .in("status", ["open", "acknowledged"])
      .order("created_at", { ascending: false })
      .limit(1)

    existingQuery = session.source_type === "table"
      ? existingQuery.eq("table_id", session.source_id)
      : existingQuery.eq("room_id", session.source_id)

    const { data: existing, error: existingError } = await existingQuery.maybeSingle()
    if (existingError) throw existingError
    if (existing) {
      return Response.json({ success: true, already_open: true, request_id: existing.id, status: existing.status })
    }

    const { data: call, error: insertError } = await supabaseCloudAdmin
      .from("restaurant_service_calls")
      .insert({
        restaurant_id: session.restaurant_id,
        table_id: session.source_type === "table" ? session.source_id : null,
        room_id: session.source_type === "room" ? session.source_id : null,
        order_id: order?.id || null,
        call_type: callType,
        status: "open",
        note: note || null,
      })
      .select("id,status")
      .single()
    if (insertError) throw insertError

    return Response.json({ success: true, request_id: call.id, status: call.status })
  } catch (error) {
    console.error("QR SERVICE REQUEST ERROR:", error)
    return Response.json({ success: false, error: "Unable to send service request" }, { status: 500 })
  }
}
