# Start Google Drive voor desktop opnieuw in de sessie van de aangemelde gebruiker. Alleen stoppen en starten:
# koppelingen, instellingen en de administratie van Drive blijven ongemoeid.
# Geplande taak "DriveHerstart" (pavan, interactief, zonder tijdschema); de waakhond (bewaking.mjs, SYSTEM) start die taak.
# Met -Droog: alleen tonen wat er zou gebeuren.
param([switch]$Droog)
$log = 'C:\mcp\logs\drive-herstart.log'
function Write-Regel($t) { $r = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $t"; if ($Droog) { $r } else { Add-Content -Path $log -Value $r -Encoding utf8 } }
$exe = Get-ChildItem 'C:\Program Files\Google\Drive File Stream\*\GoogleDriveFS.exe' -ErrorAction SilentlyContinue |
  Sort-Object { [version]$_.Directory.Name } | Select-Object -Last 1 -ExpandProperty FullName
if (-not $exe) { Write-Regel 'GoogleDriveFS.exe niet gevonden'; exit 1 }
$n = @(Get-Process GoogleDriveFS -ErrorAction SilentlyContinue).Count
if ($Droog) { Write-Regel "zou $n processen stoppen en $exe starten"; exit 0 }
Get-Process GoogleDriveFS -ErrorAction SilentlyContinue | Stop-Process -Force
for ($i = 0; $i -lt 20 -and (Get-Process GoogleDriveFS -ErrorAction SilentlyContinue); $i++) { Start-Sleep 1 }
Start-Process explorer.exe "`"$exe`""
for ($i = 0; $i -lt 60 -and -not (Get-Process GoogleDriveFS -ErrorAction SilentlyContinue); $i++) { Start-Sleep 1 }
$ok = [bool](Get-Process GoogleDriveFS -ErrorAction SilentlyContinue)
Write-Regel "Drive herstart ($n processen gestopt), draait weer: $ok"
exit [int](-not $ok)
