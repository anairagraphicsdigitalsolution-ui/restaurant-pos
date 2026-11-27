// Cloud-only release: local database and sync workers are disabled.
export const runtime = "nodejs"
export async function GET() {
  return Response.json({ enabled: false, mode: "cloud", syncEnabled: false }, { headers: { "Cache-Control": "no-store" } })
}
