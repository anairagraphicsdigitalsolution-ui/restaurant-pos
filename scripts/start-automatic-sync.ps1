$ErrorActionPreference = 'Stop'
$taskName = 'Anaira POS - Automatic Bidirectional Sync'
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task) { Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue }
Write-Host 'Cloud-only mode: local-to-cloud sync worker is disabled.' -ForegroundColor Green
exit 0
