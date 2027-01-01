# Scripts voor de beheertaak

Alleen scripts in deze map kan de beheertaak "MCP beheer" (SYSTEM) draaien, en alleen als ze
ongewijzigd op `origin/main` staan: een nieuw script komt dus via een tak, PR en merge binnen.
Naam: kleine letters, cijfers en streepjes, eindigend op `.ps1` of `.mjs`.

Starten: `node woonkamer/beheer.mjs vraag script <naam> [argumenten]`. De uitvoer (max. 8.000
tekens) komt in `C:\mcp\data\beheer\uitkomst\<id>.json`, leesbaar voor gewone gebruikers: laat
een script dus nooit geheimen uit `C:\mcp\secrets` afdrukken.

- `voorwerk-taken.ps1`: geplande taken "Voorwerk dag" en "Voorwerk nacht" (workflowy-mcp, map `voorwerk`); `draai <onderdeel>` draait een onderdeel meteen.
- `dossier-inlezen.mjs <tellen|direct|goedkoop|stand> <mapnaam in base64url> [proef]`: dossier inlezen via de API (repo workflowy-mcp) voor een sessie zonder de tool `dossier_inlezen`.
- `herstel-kopie.ps1 <draai|controle|taak>`: herstelkopie van de hele Claude-inrichting in OneDrive (`woonkamer/herstel`).
- `dienst-toevoegen.ps1 <naam>`: maakt de NSSM-dienst `mcp-<naam>` voor een server die al in `services.json` staat en gekloond en gebouwd is; bestaande diensten blijven ongemoeid.
- `wf-centraal-geheim.mjs`: zet de Workflowy-API-sleutel uit `secrets\workflowy.json` in `secrets\wf-centraal.json` (dienst `mcp-wf-centraal`); drukt alleen ja of nee af.
- `omgevingen-buiten-drive.ps1 <droog|doe|terug> [deel]`: zet de Python-omgevingen (`.venv`) en `data\uv-python` in `C:\ProgramData\mcp-omgevingen`, met een koppeling op de oude plek, zodat Google Drive er geen `desktop.ini` meer in zet.
