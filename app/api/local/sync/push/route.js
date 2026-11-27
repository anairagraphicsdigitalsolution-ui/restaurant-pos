// Cloud-only release: legacy local-to-cloud push endpoint is disabled.
export async function POST() {
  return Response.json({ success: false, mode: "cloud-only", error: "Local synchronization is disabled. Use Cloud Supabase APIs." }, { status: 410, headers: { "Cache-Control": "no-store" } })
}
