import "server-only"
import { createClient } from "@supabase/supabase-js"

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || ""
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ""

const SERVER_TIMEOUT_MS = 12000

// Keep route modules importable during CI/build analysis when deployment
// secrets are intentionally absent. Fail closed when a request actually
// attempts to use the cloud client.
const missingCloudConfig = !url || !key
const missingAnonKey = !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

function assertCloudConfig() {
  if (!url) throw new Error("Cloud Supabase URL is missing")
  if (!key) throw new Error("Cloud Supabase service-role key is missing")
  if (missingAnonKey) throw new Error("Cloud Supabase anon key is missing")
}

function createUnavailableClient(message) {
  const fail = () => { throw new Error(message) }
  const query = new Proxy(function unavailableQuery() {}, {
    get(_target, property) {
      if (property === "then") return undefined
      if (property === "catch") return undefined
      return () => query
    },
    apply: fail,
  })
  return new Proxy({}, {
    get(_target, property) {
      if (property === "from" || property === "rpc" || property === "auth") {
        return (..._args) => {
          fail()
        }
      }
      return undefined
    },
  })
}

async function serverFetch(input, init = {}) {
  if (init?.signal) return fetch(input, init)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error("Cloud database request timed out")), SERVER_TIMEOUT_MS)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

// Cloud-only server client used by the application control plane.
export const supabaseCloudAdmin = missingCloudConfig
  ? createUnavailableClient("Cloud Supabase server configuration is missing")
  : createClient(url, key, {
      global: { fetch: serverFetch },
      auth: { autoRefreshToken: false, persistSession: false },
    })

const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ""

// Server-side Cloud auth client. It never persists a session and is used only
// to validate bearer tokens against the same Cloud Supabase project.
export const supabaseCloudAuth = missingCloudConfig || missingAnonKey
  ? createUnavailableClient("Cloud Supabase auth configuration is missing")
  : createClient(url, anonKey, {
      global: { fetch: serverFetch },
      auth: { autoRefreshToken: false, persistSession: false },
    })

export function supabaseCloudUser(accessToken) {
  assertCloudConfig()
  if (!accessToken) throw new Error("Cloud Supabase access token is missing")
  return createClient(url, anonKey, {
    global: {
      fetch: serverFetch,
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    auth: { autoRefreshToken: false, persistSession: false },
  })
}
