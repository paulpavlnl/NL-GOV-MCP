# Zet de geplande taken "Voorwerk mail" en "Voorwerk nachtwaker" neer (SYSTEM). Met argument "nu" draait de nachtwaker meteen een keer.
param([string]$Actie = '')
$ErrorActionPreference = 'Stop'
$map = 'C:\mcp\repos\workflowy\voorwerk'
$script = Join-Path $map 'voorwerk.mjs'
if (-not (Test-Path $script)) { throw "$script ontbreekt" }
$node = (Get-Command node).Source
$wie = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$inst = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 40) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$taken = @{ 'Voorwerk mail' = @('mail', @('07:00', '12:00', '17:00', '21:00')); 'Voorwerk nachtwaker' = @('nachtwaker', @('05:30')) }
foreach ($naam in $taken.Keys) {
  $actieTaak = New-ScheduledTaskAction -Execute $node -Argument "`"$script`" $($taken[$naam][0])" -WorkingDirectory $map
  $momenten = $taken[$naam][1] | ForEach-Object { New-ScheduledTaskTrigger -Daily -At $_ }
  Register-ScheduledTask -TaskName $naam -Action $actieTaak -Trigger $momenten -Settings $inst -Principal $wie -Force | Out-Null
  "$naam geregistreerd: $($taken[$naam][1] -join ', ')"
}
if ($Actie -eq 'nu') { Start-ScheduledTask -TaskName 'Voorwerk nachtwaker'; 'nachtwaker gestart' }
