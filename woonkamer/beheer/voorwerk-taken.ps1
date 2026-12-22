# Voorwerk via de Claude API (repo workflowy-mcp, map voorwerk).
#   voorwerk-taken.ps1                    geplande taken "Voorwerk dag" en "Voorwerk nacht" neerzetten (SYSTEM)
#   voorwerk-taken.ps1 draai <onderdeel>  een onderdeel meteen draaien; toont alleen aantallen en fouten
param([string]$Actie = '', [string]$Onderdeel = '')
$ErrorActionPreference = 'Stop'
$map = 'C:\mcp\repos\workflowy\voorwerk'
$script = Join-Path $map 'voorwerk.mjs'
if (-not (Test-Path $script)) { throw "$script ontbreekt" }
$node = (Get-Command node).Source
if ($Actie -eq 'draai') {
  if ($Onderdeel -notmatch '^[a-z]{2,20}$') { throw 'onderdeel ontbreekt' }
  & $node $script $Onderdeel
  exit $LASTEXITCODE
}
$wie = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$inst = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 3) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$taken = @{ 'Voorwerk dag' = @('dag', @('07:00', '12:00', '16:30', '21:00')); 'Voorwerk nacht' = @('nacht', @('03:30')) }
foreach ($naam in $taken.Keys) {
  $wat = New-ScheduledTaskAction -Execute $node -Argument "`"$script`" $($taken[$naam][0])" -WorkingDirectory $map
  $momenten = $taken[$naam][1] | ForEach-Object { New-ScheduledTaskTrigger -Daily -At $_ }
  Register-ScheduledTask -TaskName $naam -Action $wat -Trigger $momenten -Settings $inst -Principal $wie -Force | Out-Null
  "$naam geregistreerd: $($taken[$naam][1] -join ', ')"
}
