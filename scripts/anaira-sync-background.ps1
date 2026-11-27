param(
  [string]$ProjectRoot = ""
)

$ErrorActionPreference = "Stop"
$taskName = "Anaira POS - Automatic Bidirectional Sync"
Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
Write-Host "Cloud-only mode: local-to-cloud background sync is disabled." -ForegroundColor Green
exit 0
