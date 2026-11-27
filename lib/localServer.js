import os from "node:os"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

const FALLBACK_TERMINAL_FILE = ".anaira-terminal-id"
function getDataDir() { return process.env.ANAIRA_LOCAL_DATA_DIR || process.cwd() }

export function getLocalServerConfig() {
  // Cloud-only release: no local Docker/Postgres operational server.
  return { enabled: false, host: "127.0.0.1", port: Number(process.env.PORT || 3000), databaseUrl: "" }
}

export function getTerminalId() {
  try {
    const file = path.join(getDataDir(), FALLBACK_TERMINAL_FILE)
    if (fs.existsSync(file)) return fs.readFileSync(file, "utf8").trim()
    const id = crypto.randomUUID()
    fs.writeFileSync(file, id, "utf8")
    return id
  } catch {
    return crypto.createHash("sha256").update(`${os.hostname()}:anaira-pos`).digest("hex").slice(0, 32)
  }
}
