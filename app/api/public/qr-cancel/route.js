import { NextResponse } from "next/server"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"

export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}))
    const orderId = String(body?.order_id || "").trim()
    const token = String(body?.token || "").trim()
    if (!orderId || !token) return NextResponse.json({ success:false, error:"Invalid cancellation request" }, { status:400 })
    const { data, error } = await supabaseCloudAdmin.rpc("cancel_public_qr_order", {
      p_session_token: token,
      p_order_id: orderId,
      p_reason: "Cancelled by customer"
    })
    if (error) return NextResponse.json({ success:false, error:error.message }, { status:400 })
    return NextResponse.json({ success:true, order:data })
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unable to cancel order"
    const unavailable = /configuration is missing|supabase url is required/i.test(message)
    return NextResponse.json({ success:false, error: unavailable ? "Order cancellation is temporarily unavailable" : "Unable to cancel order" }, { status: unavailable ? 503 : 500 })
  }
}
