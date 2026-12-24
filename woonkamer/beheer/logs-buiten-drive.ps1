# Zet logmappen die diensten open houden buiten C:\mcp (en dus buiten Google Drive), met een koppeling (junction) op
# de oude plek: alle paden blijven werken. Reden: Drive blijft een bestand dat een dienst open houdt en beschrijft
# eindeloos opnieuw uploaden en komt dan niet aan de rest toe (gemeten 23-12-2026 met spraak.log; zo hing de rij
# vermoedelijk ook van 18 tot 23-12-2026). Drive volgt een junction niet.
#   logs-buiten-drive.ps1 droog   alleen tonen
#   logs-buiten-drive.ps1 doe     diensten stoppen, mappen verplaatsen, koppelen, diensten starten
#   logs-buiten-drive.ps1 terug   mappen terugzetten (en de taak hieronder weghalen)
#   logs-buiten-drive.ps1 plan    'doe' 2 minuten na het opstarten van de pc (taak "Logs buiten Drive"), voor als een open
#                                 programma een logbestand vasthoudt; de taak verwijdert zichzelf zodra alles goed staat
param([ValidateSet('droog', 'doe', 'terug', 'plan')][string]$Actie = 'droog')
$ErrorActionPreference = 'Stop'
$basis = 'C:\ProgramData\mcp-logs'
$taak = 'Logs buiten Drive'
if ($Actie -eq 'plan') {
  $wat = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`" doe"
  $moment = New-ScheduledTaskTrigger -AtStartup
  $moment.Delay = 'PT2M'
  $wie = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $inst = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $taak -Action $wat -Trigger $moment -Settings $inst -Principal $wie -Force | Out-Null
  "$taak gepland: 2 minuten na het opstarten"
  exit 0
}
function Remove-Plan { Unregister-ScheduledTask -TaskName $taak -Confirm:$false -ErrorAction SilentlyContinue }
if ($Actie -eq 'terug') { Remove-Plan }
$mappen = [ordered]@{
  'C:\mcp\logs'                                                      = 'logs'
  'C:\mcp\repos\whatsapp\whatsapp-mcp\whatsapp-bridge\logs'          = 'whatsapp-bridge-zakelijk'
  'C:\mcp\repos\whatsapp\whatsapp-mcp-2\whatsapp-bridge\logs'        = 'whatsapp-bridge-prive'
  'C:\mcp\repos\whatsapp\mcp-lokaal\whatsapp-connector\logs'         = 'whatsapp-connector'
}
function Test-Koppeling($p) { (Test-Path $p) -and ((Get-Item $p -Force).LinkType -eq 'Junction') }
$werk = @(foreach ($p in $mappen.Keys) {
  $d = Join-Path $basis $mappen[$p]
  if (-not (Test-Path $p)) { "$p ontbreekt, overgeslagen" | Out-Host; continue }
  if ((Test-Koppeling $p) -eq ($Actie -eq 'terug')) { [pscustomobject]@{ oud = $p; nieuw = $d } } else { "$p staat al goed" | Out-Host }
})
if (-not $werk) { if ($Actie -eq 'doe') { Remove-Plan }; 'niets te doen'; exit 0 }
$diensten = @(Get-Service 'mcp-*', 'WhatsAppBridge1', 'WhatsAppBridge2' | Where-Object Status -eq 'Running')
"diensten: $($diensten.Name -join ', ')"
$werk | ForEach-Object { "$($_.oud) <-> $($_.nieuw) ($(@(Get-ChildItem $_.oud -Recurse -File -Force).Count) bestanden)" }
if ($Actie -eq 'droog') { exit 0 }

New-Item -ItemType Directory -Force $basis | Out-Null
$fout = @()
try {
  $diensten | Stop-Service -Force
  # De connector Alimentatie draait als geplande taak en houdt logs\mcp-alimentatie.log open; eigen waakhond start hem ook.
  Get-NetTCPConnection -LocalPort 3113 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
  Start-Sleep 3
  foreach ($w in $werk) {
    $gelukt = $false
    for ($i = 0; $i -lt 15 -and -not $gelukt; $i++) {
      try {
        if ($Actie -eq 'doe') {
          if (Test-Path $w.nieuw) { throw "$($w.nieuw) bestaat al" }
          [IO.Directory]::Move($w.oud, $w.nieuw)
          try { New-Item -ItemType Junction -Path $w.oud -Target $w.nieuw | Out-Null } catch { [IO.Directory]::Move($w.nieuw, $w.oud); throw }
        } else {
          [IO.Directory]::Delete($w.oud)   # alleen de koppeling, niet de inhoud
          [IO.Directory]::Move($w.nieuw, $w.oud)
        }
        $gelukt = $true
      } catch { $laatste = $_.Exception.Message; Start-Sleep 2 }
    }
    if ($gelukt) { "gelukt: $($w.oud) ($(@(Get-ChildItem $w.oud -Recurse -File -Force).Count) bestanden)" } else { $fout += "$($w.oud): $laatste" }
  }
} finally {
  foreach ($d in $diensten) { try { Start-Service $d.Name } catch { $fout += "$($d.Name) start niet: $($_.Exception.Message)" } }
  Start-ScheduledTask AlimentatieConnector -ErrorAction SilentlyContinue
}
Start-Sleep 3
Get-Service $diensten.Name | ForEach-Object { "$($_.Name) $($_.Status)" }
if ($fout) { "FOUT: $($fout -join ' | ')"; exit 1 }
if ($Actie -eq 'doe') { Remove-Plan }
exit 0
