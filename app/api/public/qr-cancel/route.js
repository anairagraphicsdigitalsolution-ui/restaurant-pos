import { NextResponse } from "next/server"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { rateLimit, rateLimitResponse, rejectOversizedRequest } from "@/lib/publicRateLimit"

export const runtime = "nodejs"

export async function POST(req) {
  const oversized = rejectOversizedRequest(req)
  if (oversized) return oversized

  const limit = rateLimit(req, "public-qr-cancel", 12)
  if (!limit.ok) return rateLimitResponse(limit)

  try {
    const body = await req.json().catch(() => ({}))
    const orderId = String(body?.order_id || "").trim()
    const token = String(body?.token || "").trim()

    if (!orderId || orderId.length > 80 || !token || token.length > 180) {
      return NextResponse.json(
        { success: false, error: "Invalid cancellation request" },
        { status: 400 }
      )
    }

    const { data, error } = await supabaseCloudAdmin.rpc("cancel_public_qr_order", {
      p_session_token: token,
      p_order_id: orderId,
      p_reason: "Cancelled by customer",
    })

    if (error) {
      const message = String(error.message || "")
      const expired = /expired|invalid.*session|session.*invalid|not authorized/i.test(message)
      return NextResponse.json(
        { success: false, error: expired ? "This QR session is no longer valid. Please scan the QR again." : "This order cannot be cancelled." },
        { status: expired ? 403 : 409 }
      )
    }

    return NextResponse.json({ success: true, order: data })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to cancel order"
    const unavailable = /configuration is missing|supabase url is required/i.test(message)
    return NextResponse.json(
      { success: false, error: unavailable ? "Order cancellation is temporarily unavailable" : "Unable to cancel order" },
      { status: unavailable ? 503 : 500 }
    )
  }
}
