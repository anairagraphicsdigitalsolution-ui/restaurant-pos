// Cloud-only release: conflict reporting belongs to the retired mobile sync pipeline.
export async function POST() {
  return Response.json({ success: false, mode: "cloud-only", error: "Mobile synchronization is disabled." }, { status: 410, headers: { "Cache-Control": "no-store" } })
}
