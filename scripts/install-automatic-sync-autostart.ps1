$ErrorActionPreference = 'Stop'
$taskName = 'Anaira POS - Automatic Bidirectional Sync'
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task) {
  Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
}
Write-Host 'Cloud-only mode: legacy sync task removed; automatic sync installation is disabled.' -ForegroundColor Green
exit 0
