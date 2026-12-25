# Maakt de Windows-dienst (NSSM) voor een nieuwe server uit services.json, met dezelfde instellingen als install.ps1.
#   dienst-toevoegen.ps1 <naam>
# Alleen als de dienst nog niet bestaat; andere diensten blijven ongemoeid.
param([Parameter(Mandatory)][ValidatePattern('^[a-z0-9-]{1,40}$')][string]$Naam)
$ErrorActionPreference = 'Stop'
$hier = Split-Path $PSScriptRoot
$root = if ($env:MCP_ROOT) { $env:MCP_ROOT } else { 'C:\mcp' }
$alle = Get-Content (Join-Path $hier 'services.json') -Raw -Encoding UTF8 | ConvertFrom-Json  # apart: PowerShell 5.1 geeft de lijst als een object door
$s = $alle | Where-Object { $_.name -eq $Naam }
if (-not $s -or $s.taak) { "$Naam staat niet als dienst in services.json"; exit 1 }
$dienst = "mcp-$Naam"
if (Get-Service $dienst -ErrorAction SilentlyContinue) { "$dienst bestaat al, niets gedaan"; exit 0 }
if (-not (Test-Path (Join-Path $root "repos\$Naam"))) { "repos\$Naam ontbreekt"; exit 1 }
# Programma's overnemen van een bestaande dienst: SYSTEM heeft nssm en node niet altijd in zijn pad.
$voorbeeld = Get-CimInstance Win32_Service -Filter "Name='mcp-proxy'"
$nssm = if ($voorbeeld.PathName -match '^"?(.+?\.exe)"?') { $Matches[1] } else { throw 'mcp-proxy niet gevonden' }
$node = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\mcp-proxy\Parameters').Application
if (-not (Test-Path $nssm) -or -not (Test-Path $node)) { throw 'nssm of node niet gevonden' }
$log = Join-Path $root "logs\$dienst.log"
& $nssm install $dienst $node | Out-Null
$instellingen = [ordered]@{
  AppParameters = "`"$(Join-Path $hier 'woonkamer.mjs')`" run $Naam"; AppDirectory = $hier; AppEnvironmentExtra = "MCP_ROOT=$root"
  Description = "MCP-server $($s.titel) (woonkamer)"; Start = 'SERVICE_AUTO_START'; AppRestartDelay = 10000; AppStdout = $log; AppStderr = $log
  AppRotateFiles = 1; AppRotateOnline = 0; AppRotateBytes = 5000000; AppStopMethodConsole = 5000; AppKillProcessTree = 1
}
foreach ($k in $instellingen.Keys) { & $nssm set $dienst $k $instellingen[$k] | Out-Null }
& $nssm set $dienst AppExit Default Restart | Out-Null
Start-Service $dienst
Start-Sleep 5
"$dienst $((Get-Service $dienst).Status)"
