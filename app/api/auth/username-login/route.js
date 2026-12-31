import { NextResponse } from "next/server"
import { supabaseCloudAdmin, supabaseCloudAuth } from "@/lib/supabaseCloudServer"
import { rateLimit, rateLimitResponse } from "@/lib/publicRateLimit"

export const runtime = "nodejs"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const PHONE_RE = /^\+?[1-9]\d{7,14}$/

export async function POST(req) {
  const limit = rateLimit(req, "login-alias-auth", 10)
  if (!limit.ok) return rateLimitResponse(limit)

  try {
    const body = await req.json()
    const identifier = String(body?.identifier || "").trim()
    const password = String(body?.password || "")
    if (!identifier || !password) return NextResponse.json({ success: false, error: "Login ID and password are required" }, { status: 400 })
    if (identifier.length > 254 || password.length > 128) return NextResponse.json({ success: false, error: "Invalid login ID or password" }, { status: 400 })

    const normalized = identifier.toLowerCase()
    const compact = normalized.replace(/[\s()-]/g, "")
    let query = supabaseCloudAdmin.from("profiles").select("id, email, phone").limit(2)
    if (PHONE_RE.test(compact)) {
      const profilePhone = compact.startsWith("+") ? compact : "+91" + compact
      query = query.eq("phone", profilePhone)
    } else if (UUID_RE.test(identifier)) {
      query = query.eq("id", identifier)
    } else {
      query = query.ilike("username", normalized)
    }

    const { data, error } = await query
    if (error) throw error
    if (!data?.length || data.length !== 1) return NextResponse.json({ success: false, error: "Invalid login ID or password" }, { status: 401 })

    const account = data[0]
    // Resolve the canonical Auth identity linked to this profile.
    const { data: authLookup, error: authLookupError } = await supabaseCloudAdmin.auth.admin.getUserById(account.id)
    if (authLookupError) throw authLookupError
    const authUser = authLookup?.user

    // Supabase stores some phone values without '+', but password sign-in expects
    // an E.164 phone identifier. Normalize the stored Auth phone before sign-in.
    const authPhone = authUser?.phone
      ? (authUser.phone.startsWith("+") ? authUser.phone : "+" + authUser.phone)
      : null
    const credentials = authUser?.email
      ? { email: authUser.email, password }
      : authPhone
        ? { phone: authPhone, password }
        : null
    if (!credentials) return NextResponse.json({ success: false, error: "Invalid login ID or password" }, { status: 401 })

    const { data: authData, error: authError } = await supabaseCloudAuth.auth.signInWithPassword(credentials)
    if (authError || !authData?.session) return NextResponse.json({ success: false, error: "Invalid login ID or password" }, { status: 401 })

    return NextResponse.json({ success: true, session: {
      access_token: authData.session.access_token,
      refresh_token: authData.session.refresh_token,
    } }, { headers: { "Cache-Control": "no-store, max-age=0", "Pragma": "no-cache" } })
  } catch (error) {
    console.error("USERNAME LOGIN ERROR:", error)
    return NextResponse.json({ success: false, error: "Unable to login. Please try again." }, { status: 500 })
  }
}
