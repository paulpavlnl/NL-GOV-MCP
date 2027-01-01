# Zet de Python-omgevingen (.venv) en de Python van uv buiten C:\mcp (en dus buiten Google Drive), met een koppeling
# (junction) op de oude plek: alle paden blijven werken. Reden: Drive zet desktop.ini in zulke mappen, en dan start geen
# enkele Python-MCP meer (30-12-2026 in alle mappen tegelijk, spraak viel op 01-01-2027 op). Drive volgt een junction niet.
#   omgevingen-buiten-drive.ps1 droog [deel]   alleen tonen: omgevingen, diensten en losse processen die ze gebruiken
#   omgevingen-buiten-drive.ps1 doe [deel]     per omgeving: diensten stoppen, verplaatsen, koppelen, diensten starten
#   omgevingen-buiten-drive.ps1 terug [deel]   omgevingen terugzetten
# [deel]: begin van de naam, bijv. garmin. Gebruikt een los proces (geen dienst, bijv. een lopende transcriptie) een
# omgeving, dan blijft die omgeving staan; het script sluit zo'n proces nooit af.
param([ValidateSet('droog', 'doe', 'terug')][string]$Actie = 'droog', [string]$Deel = '')
$ErrorActionPreference = 'Stop'
$root = 'C:\mcp'
$basis = 'C:\ProgramData\mcp-omgevingen'

function Test-Koppeling($p) { (Get-Item -LiteralPath $p -Force).LinkType -eq 'Junction' }
function Find-Omgeving($map, $diepte) {
  foreach ($m in Get-ChildItem -LiteralPath $map -Directory -Force -ErrorAction SilentlyContinue) {
    if ($m.Name -eq '.venv') { $m.FullName; continue }
    if ($m.LinkType -or $m.Name -in 'node_modules', '.git' -or $m.Name -like '.venv*' -or $diepte -le 1) { continue }
    Find-Omgeving $m.FullName ($diepte - 1)
  }
}
$werk = @(@(Find-Omgeving "$root\repos" 5) + "$root\data\uv-python" | Where-Object { Test-Path -LiteralPath $_ } | ForEach-Object {
  $naam = if ($_ -like '*\uv-python') { 'uv-python' } else { (Split-Path $_ -Parent).Substring("$root\repos\".Length).Replace('\', '-') }
  $nieuw = Join-Path $basis $naam
  if ($naam -like "$Deel*") {
    if ((Test-Koppeling $_) -eq ($Actie -eq 'terug')) { [pscustomobject]@{ naam = $naam; oud = $_; nieuw = $nieuw } } else { "$naam staat al goed" | Out-Host }
  }
})
if (-not $werk) { 'niets te doen'; exit 0 }

# Wie gebruikt deze map: de diensten (via de ouderprocessen) en de losse processen.
function Get-Gebruik($mappen) {
  $alle = @{}; Get-CimInstance Win32_Process | ForEach-Object { $alle[[int]$_.ProcessId] = $_ }
  $dienst = @{}; Get-CimInstance Win32_Service -Filter 'ProcessId > 0' | ForEach-Object { $dienst[[int]$_.ProcessId] = $_.Name }
  $uit = [pscustomobject]@{ diensten = @(); los = @() }
  foreach ($p in $alle.Values) {
    $pad = $p.ExecutablePath
    if (-not $pad -or -not ($mappen | Where-Object { $pad.StartsWith("$_\", 'OrdinalIgnoreCase') })) { continue }
    $id = [int]$p.ProcessId; $naam = $null
    for ($i = 0; $i -lt 12 -and $alle[$id]; $i++) { if ($dienst[$id] -like 'mcp-*') { $naam = $dienst[$id]; break }; $id = [int]$alle[$id].ParentProcessId }
    if ($naam) { $uit.diensten += $naam } else { $uit.los += "$($p.Name) (proces $($p.ProcessId), ouder $($alle[[int]$p.ParentProcessId].Name))" }
  }
  $uit.diensten = @($uit.diensten | Sort-Object -Unique)
  $uit
}

$fout = @()
if ($Actie -eq 'doe') { New-Item -ItemType Directory -Force $basis | Out-Null }
foreach ($w in $werk) {
  $g = Get-Gebruik @($w.oud, $w.nieuw)
  "$($w.naam): $($w.oud) <-> $($w.nieuw); diensten: $($g.diensten -join ', '); los: $($g.los -join ', ')"
  if ($Actie -eq 'droog') { continue }
  if ($g.los) { $fout += "$($w.naam): overgeslagen, in gebruik door $($g.los -join ', ')"; continue }
  $gelukt = $false; $laatste = ''
  try {
    foreach ($d in $g.diensten) { Stop-Service $d -Force }
    for ($i = 0; $i -lt 10 -and -not $gelukt; $i++) {
      Start-Sleep 2
      try {
        if ($Actie -eq 'doe') {
          if (Test-Path -LiteralPath $w.nieuw) { throw "$($w.nieuw) bestaat al" }
          [IO.Directory]::Move($w.oud, $w.nieuw)
          try { New-Item -ItemType Junction -Path $w.oud -Target $w.nieuw | Out-Null } catch { [IO.Directory]::Move($w.nieuw, $w.oud); throw }
        } else {
          [IO.Directory]::Delete($w.oud)   # alleen de koppeling, niet de inhoud
          try { [IO.Directory]::Move($w.nieuw, $w.oud) } catch { New-Item -ItemType Junction -Path $w.oud -Target $w.nieuw | Out-Null; throw }
        }
        $gelukt = $true
      } catch { $laatste = $_.Exception.Message }
    }
  } catch { $laatste = $_.Exception.Message } finally {
    foreach ($d in $g.diensten) { try { Start-Service $d } catch { $fout += "$d start niet: $($_.Exception.Message)" } }
  }
  if ($gelukt) { "$($w.naam): gelukt" } else { $fout += "$($w.naam): $laatste" }
  Start-Sleep 3
  foreach ($d in $g.diensten) { "  $d $((Get-Service $d).Status)" }
}
if ($fout) { "FOUT: $($fout -join ' | ')"; exit 1 }
exit 0
