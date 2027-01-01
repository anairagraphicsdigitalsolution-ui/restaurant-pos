import fs from "node:fs"
import path from "node:path"

const dir = path.resolve("supabase/migrations")
if (!fs.existsSync(dir)) {
  console.error(`Migration directory not found: ${dir}`)
  process.exit(1)
}

const files = fs.readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()
const versions = new Map()
const invalid = []

for (const file of files) {
  // Supabase migration versions are the complete leading numeric token.
  // Support both YYYYMMDD and YYYYMMDDHHMMSS naming conventions.
  const match = file.match(/^(\d+)_/)
  if (!match || ![8, 14].includes(match[1].length)) {
    invalid.push(file)
    continue
  }
  const version = match[1]
  const matches = versions.get(version) || []
  matches.push(file)
  versions.set(version, matches)
}

const duplicates = [...versions.entries()].filter(([, matches]) => matches.length > 1)
console.log(`Migrations inspected: ${files.length}`)
console.log(`Recognized migration versions: ${versions.size}`)

if (invalid.length) {
  console.error("\nInvalid migration filenames:")
  for (const file of invalid) console.error(`  - ${file}`)
}

if (duplicates.length) {
  console.error("\nDuplicate migration versions (must be reconciled with remote migration history before renaming):")
  for (const [version, matches] of duplicates) {
    console.error(`  ${version}`)
    for (const file of matches) console.error(`    - ${file}`)
  }
}

if (!invalid.length && !duplicates.length) {
  console.log("Migration filename audit passed: no duplicate or invalid versions.")
}

if (invalid.length || duplicates.length) process.exitCode = 1
