import { NextResponse } from "next/server"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"

export const runtime = "nodejs"

export async function POST(req) {
  try {
    const body = await req.json()
    const identifier = String(body?.identifier || "").trim()
    if (!identifier) return NextResponse.json({ success:false, error:"Enter phone number, username or user ID" }, {status:400})

    const normalized = identifier.toLowerCase()
    const phone = normalized.replace(/[\\s()-]/g, "")
    if (/^\\+?[1-9]\\d{7,14}$/.test(phone)) {
      const e164 = phone.startsWith("+") ? phone : "+91" + phone
      const { data, error } = await supabaseCloudAdmin.from("profiles").select("phone").eq("phone", e164).maybeSingle()
      if (error) throw error
      if (!data?.phone) return NextResponse.json({success:false,error:"Phone number not found"},{status:401})
      return NextResponse.json({success:true,phone:data.phone})
    }

    let query = supabaseCloudAdmin.from("profiles").select("email, phone").limit(2)
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(identifier)) query = query.eq("id", identifier)
    else query = query.ilike("username", normalized)
    const { data, error } = await query
    if (error) throw error
    if (!data?.length) return NextResponse.json({success:false,error:"Login ID not found"},{status:401})
    if (data.length > 1) return NextResponse.json({success:false,error:"Login ID is not unique"},{status:409})
    const account = data[0]
    if (!account.phone && !account.email) return NextResponse.json({success:false,error:"No login method is configured for this account"},{status:400})
    return NextResponse.json({success:true,phone:account.phone || null,email:account.phone ? null : account.email || null})
  } catch (e) {
    return NextResponse.json({success:false,error:e?.message||"Unable to resolve login"},{status:400})
  }
}
