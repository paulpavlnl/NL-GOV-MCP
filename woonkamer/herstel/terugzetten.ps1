<#
  Zet Pauls Claude-inrichting terug op een nieuwe Windows-pc vanuit deze map (OneDrive, Claude\Herstel).
  Eerst HERSTEL.md lezen. Als administrator, aangemeld als de gebruiker die alles gaat draaien:

    powershell -ExecutionPolicy Bypass -File "<deze map>\terugzetten.ps1"

  Opnieuw draaien kan: bestaande bestanden blijven staan, behalve met -Overschrijven.
  -AlleenUitpakken: alleen bestanden neerzetten (ook gebruikt door de controle van de kopie).
#>
param([string]$Root = 'C:\mcp', [string]$Thuis = $env:USERPROFILE, [switch]$AlleenUitpakken, [switch]$Overschrijven)
$ErrorActionPreference = 'Stop'
$kopie = Join-Path $PSScriptRoot 'kopie'
$tar = Join-Path $env:SystemRoot 'System32\tar.exe'
function Stap($t) { Write-Host "`n== $t" }
function Ververs-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }
function Pak-Uit($zip, $naar) {
  $bron = Join-Path $kopie "$zip.zip"
  if (-not (Test-Path -LiteralPath $bron)) { Write-Warning "$zip.zip ontbreekt"; return }
  New-Item -ItemType Directory -Force $naar | Out-Null
  $opties = @('-x'); if (-not $Overschrijven) { $opties += '-k' }
  & $tar @opties -f $bron -C $naar
  if ($LASTEXITCODE -ne 0) { throw "$zip.zip uitpakken mislukt" }
  Write-Host "  $zip"
}
function Leg-Neer {
  Stap 'Bestanden uitpakken'
  New-Item -ItemType Directory -Force "$Root\repos", "$Root\logs", "$Root\data" | Out-Null
  Pak-Uit 'sleutels' $Root
  icacls "$Root\secrets" /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null
  Pak-Uit 'mcp-bestanden' $Root
  Pak-Uit 'claude-cloud' "$Root\herstel\claude-cloud"
  Pak-Uit 'windows' "$Root\herstel\windows"
  Pak-Uit 'claude-pc' "$Root\herstel\claude-pc"
  Pak-Uit 'repos-buiten-git' "$Root\repos"
  $h = New-Item -ItemType Directory -Force "$Root\herstel\whatsapp"
  Pak-Uit 'whatsapp' $h.FullName
  Pak-Uit 'whatsapp-programma' $h.FullName
  foreach ($m in 'whatsapp-mcp', 'whatsapp-mcp-2') {
    $b = New-Item -ItemType Directory -Force "$Root\repos\whatsapp\$m\whatsapp-bridge\store"
    # Berichten en koppeling nooit over een bestaande database heen.
    if ($Overschrijven -or -not (Test-Path "$($b.FullName)\messages.db")) { Copy-Item "$h\$m\store\*" $b.FullName -Recurse -Force }
    if (Test-Path "$h\$m\whatsapp-bridge.exe") { Copy-Item "$h\$m\whatsapp-bridge.exe" $b.Parent.FullName -Force }
  }
  # Claude op deze pc: alleen wat er nog niet staat.
  $c = "$Root\herstel\claude-pc"
  foreach ($f in Get-ChildItem "$c\.claude" -Recurse -File) {
    $d = Join-Path "$Thuis\.claude" $f.FullName.Substring("$c\.claude\".Length)
    if ($Overschrijven -or -not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Force (Split-Path $d) | Out-Null; Copy-Item -LiteralPath $f.FullName $d -Force }
  }
  if (Test-Path "$c\chromebook-lokaal") {
    New-Item -ItemType Directory -Force "$Thuis\mcp-lokaal\chromebook-lokaal" | Out-Null
    Copy-Item "$c\chromebook-lokaal\*" "$Thuis\mcp-lokaal\chromebook-lokaal" -Recurse -Force
  }
  if (-not $AlleenUitpakken -and (Test-Path "$c\public")) { Copy-Item "$c\public\*" $env:PUBLIC -Force }
}

if ($AlleenUitpakken) { Leg-Neer; exit 0 }
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Start dit script als administrator.' }

Leg-Neer

Stap 'Programma''s'
$ErrorActionPreference = 'Continue'
foreach ($p in @('Git.Git', 'git'), @('OpenJS.NodeJS.LTS', 'node'), @('Python.Python.3.12', 'python'), @('NSSM.NSSM', 'nssm'), @('Tailscale.Tailscale', 'tailscale'), @('GoLang.Go', 'go'), @('astral-sh.uv', 'uv')) {
  Ververs-Path
  $g = Get-Command $p[1] -ErrorAction SilentlyContinue
  if ($g -and $g.Source -notlike '*WindowsApps*') { Write-Host "  $($p[1]): aanwezig"; continue }
  winget install -e --id $p[0] --silent --accept-package-agreements --accept-source-agreements | Out-Null
  Write-Host "  $($p[0]) klaar"
}
Ververs-Path
$ts = 'C:\Program Files\Tailscale\tailscale.exe'
$verwacht = (Get-Content "$Root\secrets\config.json" -Raw | ConvertFrom-Json).host
$nu = try { (& $ts status --json | ConvertFrom-Json).Self.DNSName.TrimEnd('.') } catch { '' }
if ($nu -ne $verwacht) {
  Write-Warning "Tailscale: deze pc heet '$nu', nodig is '$verwacht'. Doe eerst stap 3 van HERSTEL.md (oude pc uit Tailscale halen, aanmelden, naam woonkamer) en start dit script opnieuw."
  exit 1
}

Stap 'Repo''s'
git config --system --replace-all safe.directory '*'
$helper = "store --file=$($Root -replace '\\','/')/secrets/git-credentials"
$org = 'https://github.com/paulpavlnl'
# Mappen met al uitgepakte bestanden (.env) kunnen niet gekloond worden: init, ophalen, uitchecken.
$repos = @(@('nlgov', 'NL-GOV-MCP'), @('workflowy', 'workflowy-mcp'), @('studie', 'studie-literatuur-mcp'), @('verwijzing', 'verwijzingscontrole-en-uitbreiding'),
  @('chromebook', 'chromebook-tijd'), @('mail', 'mail-mcp', 'claude/private-repo-imap-mcp-gue5kz'), @('eboekhouden', 'e-boekhouden-mcp'), @('alimentatie', 'alimentatie-mcp'),
  @('garmin', 'garmin-mcp'), @('onenote', 'onenote-mcp'), @('spraak', 'spraak-mcp'), @('rvr', 'rvr-mcp'),
  @('whatsapp\whatsapp-mcp', 'whatsapp-mcp'), @('whatsapp\whatsapp-mcp-2', 'whatsapp-mcp'), @('whatsapp\mcp-lokaal', 'whatsapp-connector'))
# Repo's van na dit script: uit de kopie.
$lijst = "$Root\herstel\windows\repos.json"
if (Test-Path $lijst) {
  $bekend = $repos | ForEach-Object { $_[0] }
  foreach ($x in (Get-Content $lijst -Raw -Encoding UTF8 | ConvertFrom-Json | ForEach-Object { $_ })) { if ($x.map -notin $bekend) { $repos += , @($x.map, $x.repo) } }
}
foreach ($r in $repos) {
  $d = "$Root\repos\$($r[0])"; $tak = if ($r[2]) { $r[2] } else { 'main' }
  if (Test-Path "$d\.git") { Write-Host "  $($r[0]): aanwezig"; continue }
  New-Item -ItemType Directory -Force $d | Out-Null
  git -C $d init -q; git -C $d config credential.helper $helper
  git -C $d remote add origin "$org/$($r[1]).git"
  git -C $d fetch -q origin
  git -C $d checkout -q -f -B $tak "origin/$tak"
  if ($LASTEXITCODE -ne 0) { Write-Warning "$($r[0]): ophalen mislukt" } else { Write-Host "  $($r[0])" }
}

Stap 'Diensten, Funnel, update-taak en beheertaak (install.ps1)'
& powershell -NoProfile -ExecutionPolicy Bypass -File "$Root\repos\nlgov\woonkamer\install.ps1"

Stap 'Onderdelen die install.ps1 niet bouwt'
$env:PLAYWRIGHT_BROWSERS_PATH = "$Root\data\ms-playwright"
foreach ($m in 'eboekhouden', 'rvr') { Push-Location "$Root\repos\$m"; npx --no-install playwright install chromium; Pop-Location }
foreach ($m in 'onenote', 'spraak\opname', 'whatsapp\mcp-lokaal\gateway', 'whatsapp\mcp-lokaal\whatsapp-connector') { Push-Location "$Root\repos\$m"; npm install --no-audit --no-fund | Out-Null; Pop-Location }
$env:UV_PYTHON_INSTALL_DIR = "$Root\data\uv-python"
foreach ($m in 'whatsapp-mcp', 'whatsapp-mcp-2') { Push-Location "$Root\repos\whatsapp\$m\whatsapp-mcp-server"; uv sync --frozen --no-install-project; Pop-Location }

Stap 'Overige diensten (WhatsApp-bridges)'
$aanwezig = (Get-Service).Name
foreach ($d in Get-Content "$Root\herstel\windows\nssm.json" -Raw -Encoding UTF8 | ConvertFrom-Json | ForEach-Object { $_ }) {
  if ($d.Start -eq 'Disabled') { if ($d.Naam -in $aanwezig) { Stop-Service $d.Naam -Force; Set-Service $d.Naam -StartupType Disabled }; continue }
  if ($d.Naam -in $aanwezig) { continue }
  nssm install $d.Naam $d.Application | Out-Null
  foreach ($k in 'AppParameters', 'AppDirectory', 'AppStdout', 'AppStderr') { if ($d.$k) { nssm set $d.Naam $k $d.$k | Out-Null } }
  $extra = @($d.AppEnvironmentExtra | Where-Object { $_ }); if ($extra.Count) { nssm set $d.Naam AppEnvironmentExtra @extra | Out-Null }
  nssm set $d.Naam Start SERVICE_AUTO_START | Out-Null
  nssm start $d.Naam | Out-Null
  Write-Host "  $($d.Naam)"
}

# Google Drive zet desktop.ini in elke map onder C:\mcp (dan start geen Python-server meer) en blijft open logs uploaden. Daarom staan
# omgevingen en logs in C:\ProgramData, met een koppeling op de oude plek. Vóór de geplande taken: die gebruiken de omgevingen ook.
Stap 'Python-omgevingen en logs buiten Google Drive'
foreach ($x in 'omgevingen-buiten-drive.ps1', 'logs-buiten-drive.ps1') {
  & powershell -NoProfile -ExecutionPolicy Bypass -File "$Root\repos\nlgov\woonkamer\beheer\$x" doe
  if ($LASTEXITCODE -ne 0) { Write-Warning "$x is niet helemaal gelukt (zie hierboven); opnieuw: node $Root\repos\nlgov\woonkamer\beheer.mjs vraag script $x doe" }
}

Stap 'Geplande taken'
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$ik = [Security.Principal.WindowsIdentity]::GetCurrent().Name
foreach ($x in Get-ChildItem "$Root\herstel\windows\taken" -Filter *.xml) {
  if (Get-ScheduledTask -TaskPath '\' -TaskName $x.BaseName -ErrorAction SilentlyContinue) { continue }
  $xml = (Get-Content -LiteralPath $x.FullName -Raw) -replace 'S-1-5-21-[\d-]+', $sid -replace '<UserId>[^<]*pavan</UserId>', "<UserId>$ik</UserId>"
  try { Register-ScheduledTask -TaskName $x.BaseName -Xml $xml -ErrorAction Stop | Out-Null; Write-Host "  $($x.BaseName)" } catch { Write-Warning "$($x.BaseName): $($_.Exception.Message)" }
}

foreach ($m in 'mcp-whatsapp', 'mcp-rvr', 'mcp-eboekhouden') { Restart-Service $m -Force -ErrorAction SilentlyContinue }

Write-Host "`nKlaar. Loop nu stap 5 en verder van HERSTEL.md na (Claude-app, Office, controle)."
