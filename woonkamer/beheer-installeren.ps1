# Wordt één keer als beheerder gedraaid. Registreert de taak "MCP beheer" (SYSTEM):
# bij opstarten en elke minuut; elke run kijkt 55 s naar opdrachten (zie beheer.mjs).
$ErrorActionPreference = 'Stop'
$node = 'C:\Program Files\nodejs\node.exe'
$script = Join-Path $PSScriptRoot 'beheer.mjs'
$root = 'C:\mcp'
$uit = Join-Path $root 'logs\beheer-installeren.uitkomst'
try {
  New-Item -ItemType Directory -Force "$root\data\beheer\opdrachten", "$root\data\beheer\uitkomst" | Out-Null
  $actie = New-ScheduledTaskAction -Execute $node -Argument "`"$script`" run" -WorkingDirectory (Split-Path $PSScriptRoot)
  $t1 = New-ScheduledTaskTrigger -AtStartup
  $t2 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
  $instel = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 20) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  $wie = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName 'MCP beheer' -Action $actie -Trigger $t1, $t2 -Settings $instel -Principal $wie -Force | Out-Null
  Start-ScheduledTask -TaskName 'MCP beheer'
  "ok $(Get-Date -Format s)" | Set-Content $uit -Encoding utf8
} catch {
  "fout $($_.Exception.Message)" | Set-Content $uit -Encoding utf8
}
