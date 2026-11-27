// Cloud-only release: old mobile local-to-cloud order sync endpoint is disabled.
export async function POST() {
  return Response.json({ success: false, mode: "cloud-only", error: "Mobile background synchronization is disabled." }, { status: 410, headers: { "Cache-Control": "no-store" } })
}
