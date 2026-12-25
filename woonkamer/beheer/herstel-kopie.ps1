# Herstelkopie van de Claude-inrichting in OneDrive (woonkamer/herstel, README daar).
#   herstel-kopie.ps1 draai      kopie en HERSTEL.md nu bijwerken
#   herstel-kopie.ps1 controle   de kopie uit OneDrive uitpakken en vergelijken
#   herstel-kopie.ps1 taak       geplande taak "Claude herstelkopie" neerzetten (SYSTEM, elke dag 05:10)
param([Parameter(Mandatory)][ValidateSet('draai', 'controle', 'taak')][string]$Actie)
$ErrorActionPreference = 'Stop'
$script = Join-Path (Split-Path $PSScriptRoot) 'herstel\herstel.mjs'
$node = (Get-Command node).Source
if ($Actie -ne 'taak') {
  if ($Actie -eq 'controle') { & $node $script controle } else { & $node $script }
  exit $LASTEXITCODE
}
$wie = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$inst = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 1) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$wat = New-ScheduledTaskAction -Execute $node -Argument "`"$script`"" -WorkingDirectory (Split-Path $script)
Register-ScheduledTask -TaskName 'Claude herstelkopie' -Action $wat -Trigger (New-ScheduledTaskTrigger -Daily -At '05:10') -Settings $inst -Principal $wie -Force | Out-Null
'Claude herstelkopie geregistreerd: elke dag 05:10'
