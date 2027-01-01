import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"

const root = process.cwd()
const checks = []

function add(name, status, evidence = "") {
  checks.push({ name, status, evidence })
}

function run(label, command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    env: process.env,
    maxBuffer: 20 * 1024 * 1024,
  })
  const output = `${result.stdout || ""}${result.stderr || ""}`.trim()
  const passed = result.status === 0
  add(label, passed ? "PASS" : "FAIL", output.slice(-1800) || (passed ? "Command completed." : `Exit status: ${result.status}`))
  return passed
}

for (const required of ["package.json", "package-lock.json", "next.config.js", "app", "lib", "plugins", "supabase", "scripts"]) {
  const exists = fs.existsSync(path.join(root, required))
  add(`required:${required}`, exists ? "PASS" : "FAIL", exists ? "" : "Required path is missing.")
}

for (const [label, file] of [
  ["P0 foundation static checks", "scripts/p0-production-foundation.mjs"],
  ["Reliability static checks", "scripts/phase1-reliability-check.mjs"],
  ["P6 integration static checks", "scripts/p6-integration-hub-static.mjs"],
]) {
  if (!fs.existsSync(path.join(root, file))) {
    add(label, "FAIL", `Missing script: ${file}`)
  } else {
    run(label, process.execPath, [file])
  }
}

const migrations = spawnSync(process.execPath, ["scripts/audit-migrations.mjs"], {
  cwd: root, encoding: "utf8", env: process.env, maxBuffer: 4 * 1024 * 1024,
})
const migrationOutput = `${migrations.stdout || ""}${migrations.stderr || ""}`.trim()
add("Supabase migration version audit", migrations.status === 0 ? "PASS" : "FAIL", migrationOutput.slice(-2400))

if (process.env.SKIP_RUNTIME_CHECKS === "1") {
  add("Next.js production build", "BLOCKED", "Skipped by SKIP_RUNTIME_CHECKS=1.")
  add("TypeScript typecheck", "BLOCKED", "Skipped by SKIP_RUNTIME_CHECKS=1.")
  add("ESLint", "BLOCKED", "Skipped by SKIP_RUNTIME_CHECKS=1.")
} else {
  const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm"
  run("Next.js production build", npmCommand, ["run", "build"])
  run("TypeScript typecheck", npmCommand, ["run", "typecheck"])
  run("ESLint", npmCommand, ["run", "lint"])
}

add("Live Supabase/RLS E2E", "BLOCKED", "Requires an isolated deployed test project and authorized test credentials; never run destructive checks against production.")
add("CRM ↔ Restaurant SaaS E2E", "BLOCKED", "Requires both deployed environments, test tenants, provider credentials and webhook failure/replay tests.")
add("QR → POS → KOT → billing → payment E2E", "BLOCKED", "Requires an end-to-end test tenant and payment-provider sandbox credentials.")
add("Offline/local sync conflict E2E", "BLOCKED", "Requires local runtime plus online/offline device testing.")
add("Thermal printer/Bluetooth/payment terminal/kiosk E2E", "BLOCKED", "Requires physical devices and a controlled test environment.")
add("Android release build", "BLOCKED", "Requires Android SDK/Gradle toolchain and signing configuration.")
add("Electron Windows installer", "BLOCKED", "Requires Windows build environment and installer signing/release validation.")

const blocking = checks.filter((check) => check.status !== "PASS")
const report = {
  phase: "P7",
  generated_at: new Date().toISOString(),
  certified: blocking.length === 0,
  status: blocking.length === 0 ? "PRODUCTION CERTIFIED" : "RELEASE CANDIDATE / NOT PRODUCTION CERTIFIED",
  checks,
  summary: {
    pass: checks.filter((check) => check.status === "PASS").length,
    fail: checks.filter((check) => check.status === "FAIL").length,
    blocked: checks.filter((check) => check.status === "BLOCKED").length,
  },
}
const docs = path.join(root, "docs")
fs.mkdirSync(docs, { recursive: true })
fs.writeFileSync(path.join(docs, "P7_FINAL_CERTIFICATION.json"), JSON.stringify(report, null, 2) + "\n")
fs.writeFileSync(path.join(docs, "P7_FINAL_CERTIFICATION.md"), [
  "# P7 — Final Enterprise Certification",
  "",
  `Generated: ${report.generated_at}`,
  "",
  `**Status: ${report.status}**`,
  "",
  `PASS: ${report.summary.pass} · FAIL: ${report.summary.fail} · BLOCKED: ${report.summary.blocked}`,
  "",
  "Static checks and local build checks do not replace live provider, tenant-isolation, hardware or cross-product E2E certification.",
  "",
  "## Results",
  "",
  ...checks.map((check) => `- **${check.status}** ${check.name}${check.evidence ? ` — ${check.evidence.replaceAll("\\n", " ")}` : ""}`),
  "",
  "## Release gate",
  "",
  "Do not label this release production-certified while any check is FAIL or BLOCKED. External checks require isolated test tenants and explicit test credentials; production data must not be used for destructive tests.",
  "",
].join("\n"))
console.log(JSON.stringify(report, null, 2))
if (blocking.length > 0) process.exitCode = 2
