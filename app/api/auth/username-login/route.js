import { NextResponse } from "next/server"
import { supabaseCloudAdmin, supabaseCloudAuth } from "@/lib/supabaseCloudServer"

export const runtime = "nodejs"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const PHONE_RE = /^\+?[1-9]\d{7,14}$/

export async function POST(req) {
  try {
    const body = await req.json()
    const identifier = String(body?.identifier || "").trim()
    const password = String(body?.password || "")
    if (!identifier || !password) {
      return NextResponse.json({ success: false, error: "Login ID and password are required" }, { status: 400 })
    }
    if (identifier.length > 254 || password.length > 128) {
      return NextResponse.json({ success: false, error: "Invalid login credentials" }, { status: 400 })
    }

    const normalized = identifier.toLowerCase()
    const compact = normalized.replace(/[\s()-]/g, "")
    let query = supabaseCloudAdmin.from("profiles").select("email, phone").limit(2)

    if (PHONE_RE.test(compact)) {
      const phone = compact.startsWith("+") ? compact : "+91" + compact
      query = query.eq("phone", phone)
    } else if (UUID_RE.test(identifier)) {
      query = query.eq("id", identifier)
    } else {
      query = query.ilike("username", normalized)
    }

    const { data, error } = await query
    if (error) throw error
    if (!data?.length || data.length !== 1) {
      return NextResponse.json({ success: false, error: "Invalid login ID or password" }, { status: 401 })
    }

    const account = data[0]
    const credentials = account.phone
      ? { phone: account.phone, password }
      : account.email
        ? { email: account.email, password }
        : null

    if (!credentials) {
      return NextResponse.json({ success: false, error: "Invalid login ID or password" }, { status: 401 })
    }

    // Resolve the alias and verify the password in the same server request.
    // Never return the underlying email/phone mapping to an unauthenticated caller.
    const { data: authData, error: authError } = await supabaseCloudAuth.auth.signInWithPassword(credentials)
    if (authError || !authData?.session) {
      return NextResponse.json({ success: false, error: "Invalid login ID or password" }, { status: 401 })
    }

    return NextResponse.json({
      success: true,
      session: {
        access_token: authData.session.access_token,
        refresh_token: authData.session.refresh_token,
      },
    }, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        "Pragma": "no-cache",
      },
    })
  } catch (error) {
    console.error("USERNAME LOGIN ERROR:", error)
    return NextResponse.json({ success: false, error: "Unable to login. Please try again." }, { status: 500 })
  }
}
