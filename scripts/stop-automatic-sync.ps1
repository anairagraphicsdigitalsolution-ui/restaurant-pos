$ErrorActionPreference = "SilentlyContinue"
$taskName = "Anaira POS - Automatic Bidirectional Sync"
if (Get-ScheduledTask -TaskName $taskName) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  Write-Host "Removed scheduled sync task: $taskName" -ForegroundColor Yellow
}
Get-CimInstance Win32_Process |
  Where-Object {
    $_.Name -eq "node.exe" -and
    $_.CommandLine -like "*scripts*sync-worker.mjs*"
  } |
  ForEach-Object {
    Write-Host "Stopping legacy sync worker PID $($_.ProcessId)..." -ForegroundColor Yellow
    Stop-Process -Id $_.ProcessId -Force
  }
Write-Host "Cloud-only mode active: Anaira local-to-cloud sync worker stopped." -ForegroundColor Green
