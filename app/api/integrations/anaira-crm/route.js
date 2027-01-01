import { NextResponse } from "next/server"
import crypto from "node:crypto"
import net from "node:net"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { requireApiUser } from "@/lib/serverAuth"
import { resolveRestaurantForUser } from "@/lib/restaurantResolver"

export const runtime = "nodejs"

const hash = value => crypto.createHash("sha256").update(String(value)).digest("hex")

const secret = () => {
  const value = process.env.ANAIRA_SECRET_KEY || process.env.ANAIRA_SECRET
  if (!value || value.length < 32) throw new Error("ANAIRA_SECRET_KEY must be configured with at least 32 characters")
  return crypto.createHash("sha256").update(value).digest()
}

const seal = value => {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv("aes-256-gcm", secret(), iv)
  const encrypted = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()])
  return [iv.toString("base64"), cipher.getAuthTag().toString("base64"), encrypted.toString("base64")].join(".")
}

function isPrivateHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "")
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host === "metadata.google.internal") return true
  if (net.isIP(host) === 4) {
    const [a, b] = host.split(".").map(Number)
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
  }
  if (net.isIP(host) === 6) {
    return host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe8") ||
      host.startsWith("fe9") || host.startsWith("fea") || host.startsWith("feb")
  }
  return false
}

function validateCrmBaseUrl(value) {
  let url
  try {
    url = new URL(String(value || "").trim())
  } catch {
    throw new Error("Enter a valid CRM base URL")
  }
  const localDevelopment = process.env.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1", "::1"].includes(url.hostname.replace(/^\[|\]$/g, ""))
  if (url.protocol !== "https:" && !(localDevelopment && url.protocol === "http:")) {
    throw new Error("CRM endpoint must use HTTPS")
  }
  if (url.username || url.password || isPrivateHost(url.hostname)) {
    throw new Error("CRM endpoint host is not allowed")
  }
  if (url.search || url.hash) throw new Error("CRM base URL cannot contain query or fragment")
  return url.toString().replace(/\/+$/, "")
}

async function context(req) {
  const user = await requireApiUser(req)
  const resolved = await resolveRestaurantForUser(user)
  if (!resolved.restaurantId) throw new Error("Restaurant profile not found")

  const { data: profile, error } = await supabaseCloudAdmin
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle()
  if (error) throw error
  if (!["admin", "super_admin"].includes(String(profile?.role || "").toLowerCase())) {
    throw new Error("Restaurant admin access required")
  }
  return { restaurantId: resolved.restaurantId }
}

export async function GET(req) {
  try {
    const { restaurantId } = await context(req)
    const { data, error } = await supabaseCloudAdmin
      .from("anaira_crm_connections")
      .select("id,restaurant_id,crm_base_url,status,restaurant_api_key_last4,capabilities,last_sync_at,last_error,created_at,updated_at")
      .eq("restaurant_id", restaurantId)
      .maybeSingle()
    if (error) throw error
    return NextResponse.json({ ok: true, connection: data || null }, {
      headers: { "Cache-Control": "no-store" },
    })
  } catch (error) {
    const message = error?.message || "Unable to load CRM connection"
    const status = /admin access|permission|authentication|session/i.test(message) ? 403 : 400
    return NextResponse.json({ ok: false, error: message }, { status })
  }
}

export async function POST(req) {
  try {
    const { restaurantId } = await context(req)
    const body = await req.json().catch(() => ({}))
    const action = String(body.action || "connect").trim().toLowerCase()

    if (action === "generate_key") {
      const apiKey = "anr_" + crypto.randomBytes(30).toString("base64url")
      const { data, error } = await supabaseCloudAdmin
        .from("anaira_crm_connections")
        .upsert({
          restaurant_id: restaurantId,
          restaurant_api_key_hash: hash(apiKey),
          restaurant_api_key_last4: apiKey.slice(-4),
          status: "disconnected",
          revoked_at: null,
          updated_at: new Date().toISOString(),
        }, { onConflict: "restaurant_id" })
        .select("id,restaurant_id,status,restaurant_api_key_last4")
        .single()
      if (error) throw error
      return NextResponse.json({ ok: true, connection: data, generated_api_key: apiKey }, {
        headers: { "Cache-Control": "no-store" },
      })
    }

    if (action === "disconnect") {
      const { error } = await supabaseCloudAdmin
        .from("anaira_crm_connections")
        .update({
          status: "disconnected",
          revoked_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("restaurant_id", restaurantId)
      if (error) throw error
      return NextResponse.json({ ok: true, status: "disconnected" }, {
        headers: { "Cache-Control": "no-store" },
      })
    }

    if (action !== "connect") throw new Error("Unsupported CRM connection action")
    const crmBase = validateCrmBaseUrl(body.crm_base_url)
    const crmKey = String(body.crm_api_key || "").trim()
    if (!crmKey || crmKey.length > 4096) throw new Error("A valid CRM API key is required")

    let apiKey = String(body.restaurant_api_key || "").trim()
    let generated = false
    if (!apiKey) {
      apiKey = "anr_" + crypto.randomBytes(30).toString("base64url")
      generated = true
    }
    if (!/^anr_[A-Za-z0-9_-]{30,100}$/.test(apiKey)) {
      throw new Error("Restaurant integration key format is invalid")
    }

    const capabilities = body.capabilities && typeof body.capabilities === "object" && !Array.isArray(body.capabilities)
      ? body.capabilities
      : undefined

    const row = {
      restaurant_id: restaurantId,
      crm_base_url: crmBase,
      crm_api_key: seal(crmKey),
      restaurant_api_key_hash: hash(apiKey),
      restaurant_api_key_last4: apiKey.slice(-4),
      status: "connected",
      revoked_at: null,
      ...(capabilities ? { capabilities } : {}),
      last_error: null,
      updated_at: new Date().toISOString(),
    }

    const { data, error } = await supabaseCloudAdmin
      .from("anaira_crm_connections")
      .upsert(row, { onConflict: "restaurant_id" })
      .select("id,restaurant_id,crm_base_url,status,restaurant_api_key_last4,capabilities,last_sync_at,last_error")
      .single()
    if (error) throw error
    return NextResponse.json({
      ok: true,
      connection: data,
      generated_api_key: generated ? apiKey : null,
    }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    const message = error?.message || "Unable to save CRM connection"
    const status = /admin access|permission|authentication|session/i.test(message) ? 403 : 400
    return NextResponse.json({ ok: false, error: message }, { status })
  }
}
