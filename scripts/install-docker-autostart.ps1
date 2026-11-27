$ErrorActionPreference='Stop'
$names=@('Anaira POS - Local Docker Stack','Anaira POS - Automatic Bidirectional Sync')
foreach($name in $names){$task=Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue;if($task){Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue;Unregister-ScheduledTask -TaskName $name -Confirm:$false}}
Write-Host 'Cloud-only mode: Docker/local database auto-start is disabled.' -ForegroundColor Green
exit 0
