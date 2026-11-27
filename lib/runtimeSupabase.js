/**
 * Anaira POS Cloud-only runtime configuration.
 * Local Supabase credentials and legacy mode flags are intentionally ignored.
 */
export function getCloudSupabaseConfig() {
  return {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL || "",
    anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  }
}

export function getLocalSupabaseConfig() {
  return { url: "", anonKey: "", serviceRoleKey: "" }
}

export function getSupabaseRuntimeConfig() {
  const cloud = getCloudSupabaseConfig()
  return { url: cloud.url, key: cloud.anonKey, mode: "cloud" }
}

export function getServerSupabaseRuntimeConfig() {
  const cloud = getCloudSupabaseConfig()
  return { url: cloud.url, key: cloud.serviceRoleKey, mode: "cloud" }
}

export function isLocalSupabasePrimary() {
  return false
}
