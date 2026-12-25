# Geplande taken, diensten, Tailscale en programmaversies vastleggen voor de herstelkopie (herstel.mjs).
param([Parameter(Mandatory)][string]$Uit)
$ErrorActionPreference = 'Continue'
function Bewaar($naam, $wat) { ConvertTo-Json -InputObject @($wat) -Depth 5 | Set-Content -LiteralPath (Join-Path $Uit $naam) -Encoding utf8 }
New-Item -ItemType Directory -Force (Join-Path $Uit 'taken') | Out-Null

$taken = Get-ScheduledTask -TaskPath '\' | Where-Object { $_.TaskName -notmatch '^(OneDrive (Reporting|Startup|Per-Machine)|MicrosoftEdge|GoogleUpdate|Adobe|npcap|User_Feed)' }
$lijst = foreach ($t in $taken) {
  $t | Export-ScheduledTask | Set-Content -LiteralPath (Join-Path $Uit "taken\$($t.TaskName).xml") -Encoding Unicode
  # Geen argumenten met een lange waarde in het document (kan een sleutel zijn).
  $actie = (@($t.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments)" }) -join '; ') -replace '[A-Za-z0-9_-]{32,}', '[...]'
  [pscustomobject]@{ Naam = $t.TaskName; Account = $t.Principal.UserId; Stand = "$(if ($t.Settings.Enabled) { 'aan' } else { 'uit' })"; Actie = $actie }
}
Bewaar 'taken.json' $lijst

$diensten = Get-CimInstance Win32_Service | Where-Object { $_.Name -match '^mcp-|^WhatsApp|^Tailscale$' } | Sort-Object Name
Bewaar 'diensten.json' ($diensten | Select-Object Name, StartMode, State, StartName, PathName)
# NSSM-instellingen: genoeg om een dienst met nssm install/set opnieuw te maken (terugzetten.ps1).
$nssm = foreach ($d in $diensten) {
  $p = Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\$($d.Name)\Parameters" -ErrorAction SilentlyContinue
  if ($p.Application) {
    [pscustomobject]@{ Naam = $d.Name; Start = $d.StartMode; Application = $p.Application; AppParameters = $p.AppParameters; AppDirectory = $p.AppDirectory
      AppEnvironmentExtra = @($p.AppEnvironmentExtra); AppStdout = $p.AppStdout; AppStderr = $p.AppStderr }
  }
}
Bewaar 'nssm.json' $nssm

$ts = 'C:\Program Files\Tailscale\tailscale.exe'
if (Test-Path $ts) { & $ts serve status --json | Set-Content -LiteralPath (Join-Path $Uit 'tailscale-serve.json') -Encoding utf8 }

$sleutels = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'Registry::HKEY_USERS\S-1-5-21-*\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
$prog = Get-ItemProperty $sleutels -ErrorAction SilentlyContinue | Where-Object {
  $_.DisplayName -match '^(Git( version.*)?$|Node\.js|Python 3|Go Programming|Tailscale|NSSM|uv|astral|Microsoft 365|Microsoft OneDrive|Google Drive|Claude|Workflowy|ManicTime|Google Chrome|PowerToys|Microsoft Office)' -and
  $_.DisplayName -notmatch '^Python .*(Add to Path|Core|Development|Documentation|Executables|pip|Standard|Tcl|Test|Launcher)'
} | ForEach-Object { [pscustomobject]@{ Naam = $_.DisplayName; Versie = $_.DisplayVersion } } | Sort-Object Naam, Versie -Unique
Bewaar 'programmas.json' $prog
exit 0
