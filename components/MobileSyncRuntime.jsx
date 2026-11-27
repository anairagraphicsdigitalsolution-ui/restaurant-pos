"use client"

// Cloud-only deployment: local-device <-> Cloud Supabase background sync is
// intentionally disabled. Normal Supabase Cloud API/auth/realtime traffic is
// unaffected. Keep this component as a compatibility stub for older layouts.
export default function MobileSyncRuntime() {
  return null
}
