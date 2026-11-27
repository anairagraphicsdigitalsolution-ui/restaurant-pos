// Cloud-only release: legacy local-to-cloud sync endpoint is permanently disabled.
const disabled = () => Response.json({ success: false, mode: "cloud-only", error: "Local synchronization is disabled. Use Cloud Supabase APIs." }, { status: 410, headers: { "Cache-Control": "no-store" } })
export async function GET() { return disabled() }
export async function POST() { return disabled() }
