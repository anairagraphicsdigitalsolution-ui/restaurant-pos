import { NextResponse } from "next/server"
import { getLocalServerConfig } from "@/lib/localServer"

export async function GET() {
  const config = getLocalServerConfig()
  return NextResponse.json({ localServerEnabled: false, deviceType: "pos", offlineEnabled: false, mode: "cloud" }, { headers: { "Cache-Control": "no-store" } })
}
