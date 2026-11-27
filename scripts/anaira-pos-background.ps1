$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Set-Location $root
$env:HOST='127.0.0.1'; $env:PORT='3000'
$env:ANAIRA_LOCAL_SERVER_ENABLED='false'; $env:ANAIRA_LOCAL_PRIMARY='false'; $env:NEXT_PUBLIC_ANAIRA_LOCAL_PRIMARY='false'
$logDir=Join-Path $root 'logs'; New-Item -ItemType Directory -Force $logDir | Out-Null
$log=Join-Path $logDir 'anaira-pos-background.log'
Add-Content $log "$(Get-Date -Format s) Starting Anaira Cloud-only POS."
npm run start *>> $log
exit $LASTEXITCODE
