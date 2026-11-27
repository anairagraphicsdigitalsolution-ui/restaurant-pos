// Cloud-only release: old mobile cloud-to-local sync endpoint is disabled.
export async function GET() {
  return Response.json({ success: false, mode: "cloud-only", error: "Mobile background synchronization is disabled." }, { status: 410, headers: { "Cache-Control": "no-store" } })
}
