$ErrorActionPreference='Stop'
$env:NEXT_PUBLIC_ANAIRA_LOCAL_PRIMARY='false'
$env:ANAIRA_LOCAL_PRIMARY='false'
$env:ANAIRA_LOCAL_SERVER_ENABLED='false'
Write-Host 'Starting Anaira POS in Cloud-only mode. Local database and sync workers are disabled.' -ForegroundColor Green
npm run dev -- -H 0.0.0.0
