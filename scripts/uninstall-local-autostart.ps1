$ErrorActionPreference = "Stop"
$tasks = @("Anaira POS - Local Docker Stack", "Anaira POS - Automatic Bidirectional Sync")
foreach ($task in $tasks) {
  if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $task -Confirm:$false
    Write-Host "Removed scheduled task: $task" -ForegroundColor Yellow
  }
}
# Do not change the global Docker Desktop startup setting; other applications
# on this PC may depend on Docker. This only removes Anaira-specific tasks.
Write-Host "Anaira local database/sync auto-start tasks removed. Docker Desktop startup was left unchanged." -ForegroundColor Green
