# Woonkamer: alle MCP-servers op de eigen pc

Alle MCP-servers die op Render draaiden, plus WhatsApp en OneNote van de Surface Book, draaien op de
woonkamer-pc (Windows, altijd aan). Claude.ai bereikt ze via Tailscale Funnel op één vast https-adres:

| Server | Connector-URL (`<host>` = `<pc>.<tailnet>.ts.net`) |
| --- | --- |
| NL-GOV-MCP (Overheidsdata), deelbaar | `https://<host>/nlgov/mcp` |
| Workflowy | `https://<host>/workflowy/mcp?key=<CONNECTOR_TOKEN>` |
| DDS-mail | `https://<host>/mail/mcp?key=<MCP_AUTH_TOKEN>` |
| Studie-literatuur | `https://<host>/studie/mcp/<MCP_PATH_SECRET>` |
| Verwijzingscontrole en LiDO | `https://<host>/verwijzing/mcp/<MCP_PATH_SECRET>` |
| e-Boekhouden | `https://<host>/eboekhouden/mcp/<MCP_AUTH_TOKEN>` (claude.ai bereikt alleen poort 443; :10000 blijft ook werken) |
| Chromebook-tijd (ManicTime Web source) | `https://<host>/chromebook/ws/<SECRET>/timeline` |
| Chromebook-tijd (connector: `chromebook_tijdlijn`, `chromebook_status`) | `https://<host>/chromebook/mcp/<sleutel>`; de sleutel maakt de dienst zelf aan in `C:\mcp\data\chromebook-mcp-sleutel.txt` (`MCP_KEY_FILE`) |
| Alimentatie (connector: `alimentatie_berekenen`) | `https://<host>/alimentatie/mcp/<sleutel>`; de sleutel maakt de server zelf aan in `C:\mcp\data\alimentatie-mcp-sleutel.txt` (`MCP_KEY_FILE`). Geen NSSM-dienst maar geplande taak `AlimentatieConnector` van de aangemelde gebruiker (Excel via COM; LocalSystem heeft geen Office), met waakhond `AlimentatieWaakhond`; veld `taak` in `services.json` |
| Zivver | `https://<host>/zivver/mcp/<sleutel>`; de sleutel maakt de dienst zelf aan in `C:\mcp\data\zivver-mcp-sleutel.txt` (`MCP_KEY_FILE`) |
| WF-centraal (uitsluitend Workflowy) | `https://<host>/wf-centraal/mcp/<sleutel>`, ook voor Gemini Enterprise; de sleutel maakt de dienst zelf aan in `C:\mcp\data\wf-centraal-mcp-sleutel.txt` (`MCP_KEY_FILE`). De API-sleutel van Workflowy staat in `C:\mcp\secrets\wf-centraal.json` (`beheer/wf-centraal-geheim.mjs`) |
| Portaal (geen connector maar een webapp) | `https://<host>/portaal/`; eigen koppelcode, zie de README van de repo `portaal` |
| Portaal voor Gemini Enterprise (authenticatie "Geen") | `https://<host>/portaal/mcp/<sleutel>`; de sleutel maakt de dienst zelf aan in `C:\mcp\data\portaal\mcp-sleutel.txt` (`MCP_KEY_FILE`), het adres is te kopiëren op het scherm Gemini van het portaal |
| Composio en LisTARDIS voor Gemini Enterprise (authenticatie "Geen") | `https://<host>/composio/mcp/<geheim>` en `https://<host>/listardis/mcp/<geheim>`; `doorgifte.mjs` in de proxy zet de sleutel erbij. De paden staan in `C:\mcp\data\doorgifte.json` |
| TipuApp voor Gemini Enterprise (authenticatie "Geen") | `https://<host>/tipuapp/mcp/<geheim>`; TipuApp kent alleen OAuth, daarom eerst één keer aanmelden op `https://<host>/tipuapp/aanmelden/<geheim>` (`tipuapp.mjs`, stand in `C:\mcp\secrets\tipuapp.json`). Opnieuw koppelen: dat bestand weghalen en de aanmeldpagina openen |
| DDS-mail, Workflowy, Garmin, Spraak voor Gemini Enterprise | `https://<host>/<route>/mcp/<sleutel>`: dezelfde sleutel als `?key=`, maar in het pad (`sleutelpad` in `proxy.mjs`); Gemini roept adressen met `?key=` niet aan. MijnRvR kent beide vormen zelf |
| WhatsApp, OneNote | `https://<host>/whatsapp/...`, `https://<host>/onenote/...` (via `secrets/services.local.json`) |

De ingevulde URL's staan na de installatie in `C:\mcp\secrets\urls.txt` (`node woonkamer.mjs status`).

## Hoe het werkt

- `services.json`: per server de repo, poort, route, installeer-, bouw- en startopdracht.
- `woonkamer.mjs run <naam>`: zo start Windows (NSSM) elke server, met zijn geheimen uit
  `C:\mcp\secrets\<naam>.json`. Elke server is een Windows-dienst `mcp-<naam>` met automatisch starten en
  herstart na een crash; ze draaien zonder dat iemand ingelogd is.
- `proxy.mjs` (dienst `mcp-proxy`, 127.0.0.1:8080): Funnel-poort 443 komt hier binnen en gaat per pad naar de
  juiste server, met het pad zonder voorvoegsel.
- `sessieherstel.mjs` (in de proxy, sinds 20-11-2026): per route één warme MCP-sessie bij de server. `initialize`
  wordt meteen uit het bewaarde antwoord beantwoord en verzoeken zonder geldige sessie (geen sessie-id, of een id
  van vóór een herstart) gaan via de warme sessie in plaats van 400/404. Reden: geplande cloudsessies verbinden
  met alle connectors tegelijk en misten de connectors die eerst nog een sessie moesten opbouwen. De warme
  sessies staan in `C:\mcp\secrets\proxy-warm.json` en komen na een herstart vanzelf terug; `http://127.0.0.1:8080/`
  toont ze per route. Log (`C:\mcp\logs\mcp-proxy.log`): per verzoek `rpc` en `herstel`. Uit: `PROXY_SESSIEHERSTEL=0`.
- Taak "MCP woonkamer update" (SYSTEM, elk uur): nieuwe commits ophalen, installeren/bouwen, dienst herstarten;
  lukt bouwen niet, dan terug naar de vorige versie. Log: `C:\mcp\logs\update.log`.
- Tailscale draait unattended, dus ook na een herstart zonder aanmelding.

## Waakhond (`bewaking.mjs`)

Geplande taak (SYSTEM, elke 2 minuten) start `C:\mcp\install\funnel-bewaking.ps1`, een doorverwijzing
(`bewaking-taak.ps1`) naar `bewaking.mjs` in deze map; ontbreekt die, dan draait de oude bewaking
(`funnel-bewaking.oud.ps1`). Een wijziging hier is dus actief zodra de repo bijgewerkt is.

1. **Diensten:** elke route moet via de proxy lokaal antwoorden (HTTP < 500). Twee rondes achter elkaar niet:
   `Restart-Service` van die dienst (hoogstens eens per 10 minuten). Antwoordt geen enkele route: de proxy.
   NSSM herstart een dienst die stopt al zelf; dit vangt een dienst die draait maar hangt.
2. **Funnel en Tailscale:** relays van buitenaf en `tailscale status`. Gaat het mis, dan per actieve adapter
   met standaardroute een test naar controlplane.tailscale.com. Werkt de ene adapter wel en de andere niet:
   die adapter herstarten (hoogstens eens per 15 minuten), daarna Tailscale (hoogstens eens per 5 minuten;
   zonder werkende adapter eens per 15). Aanleiding: 26/27-11-2026 hing de USB-adapter en raakte Tailscale uitgelogd.
3. **Alarm:** duurt een storing 15 minuten of langer, dan één melding via de projecttaak
   (`C:\mcp\data\claude-taken\taak.json`, zelfde route als het voorfilter), na 6 uur opnieuw; na herstel "opgelost".
   Elke storingsmelding vraagt Claude om Paul één korte pushmelding te sturen als het herstel niet lukt (`MELD_PAUL`);
   lukt het wel, dan hoort Paul niets.
4. **WhatsApp:** beide bridges (8082 zakelijk, 8081 privé) moeten op `/api/health` melden dat ze met WhatsApp
   verbonden zijn. Zo niet: na 15 minuten een eigen melding met de oorzaak (clientversie geweigerd, koppeling
   verbroken, niet verbonden), los van het alarm onder 3. De bridge verbindt zelf opnieuw; de waakhond herstart
   hem niet. Aanleiding: 21/22-12-2026, WhatsApp weigerde de oude versie terwijl dienst en poort goed waren.
5. **Google Drive:** heel `C:\mcp` staat via Google Drive voor desktop (paul@pavl.nl) in `Mijn computer/mcp`; ook de
   WhatsApp-bestanden lopen daarlangs. Drive moet draaien, `C:\mcp` moet gekoppeld zijn en de wachtrij moet bewegen
   (dezelfde stap twee uur vooraan met 50 of meer wachtende stappen = storing). Zo niet, dan start de waakhond Drive na
   6 minuten zelf opnieuw op (geplande taak `DriveHerstart`, `drive-herstart.ps1`, log `C:\mcp\logs\drive-herstart.log`).
   Helpt dat binnen 30 minuten niet, dan één melding aan Claude via de projecttaak (lukt die niet: in de LisTARDIS-Inbox); geen mail. Koppelingen en instellingen
   van Drive blijven ongemoeid. Aanleiding: 18 tot 23-12-2026 hing de wachtrij zonder dat iemand het zag.

**Proefbestand (24-12-2026):** de waakhond schrijft elk uur `C:\mcp\data\bewaking\drive-proef.txt` en kijkt of die versie in Drive
aankomt; na 3 uur niet = storing (zelfde stappen: Drive herstarten, dan één bericht). Stand: `drive.proef` in `status.json`.

**Logmappen buiten Drive (23-12-2026):** `C:\mcp\logs` en de logmappen van WhatsApp (twee bridges, connector) zijn na
`beheer/logs-buiten-drive.ps1 doe` koppelingen (junctions) naar `C:\ProgramData\mcp-logs`. Paden blijven gelijk. Reden: Drive blijft een
bestand dat een dienst open houdt en beschrijft steeds opnieuw uploaden en blokkeert dan de rij. Nieuwe diensten: log
naar `C:\mcp\logs`, nooit een open logbestand elders in `C:\mcp`. Terug: `beheer.mjs vraag script logs-buiten-drive.ps1 terug`.

Log: `C:\mcp\logs\funnel-bewaking.log`; stand: `C:\mcp\data\bewaking\status.json`. Proberen zonder iets te doen:
`node bewaking.mjs --droog` (testen met `MCP_ROOT`, `WOONKAMER_HOST`, `WOONKAMER_PROXY`). Uit (alleen meten):
bestand `C:\mcp\data\bewaking\uit`. Terug naar de oude bewaking: `funnel-bewaking.oud.ps1` terugkopiëren naar
`funnel-bewaking.ps1` in `C:\mcp\install`.

## Installeren (door Claude Code op de woonkamer-pc)

1. `git clone https://github.com/paulpavlnl/NL-GOV-MCP C:\mcp\repos\nlgov`
2. Geheimen: per service in `services.json` (veld `renderId`) de environment variables uit Render als JSON
   (`{"SLEUTEL": "waarde"}`) in `C:\mcp\secrets\<naam>.json`. Snelst: een Render-API-sleutel in
   `C:\mcp\secrets\render-api-key.txt`; het script haalt dan alles zelf op (`node woonkamer.mjs render-env`).
3. Als administrator: `powershell -ExecutionPolicy Bypass -File C:\mcp\repos\nlgov\woonkamer\install.ps1`
4. Meldt Funnel dat het nog aangezet moet worden: de getoonde link openen en goedkeuren, script opnieuw draaien.

## Servers als geplande taak (veld `taak`)

Een server die een programma van de aangemelde gebruiker nodig heeft (alimentatie: Excel via COM) draait niet als
NSSM-dienst onder LocalSystem, maar als geplande taak van die gebruiker (`"taak": "<taaknaam>"` in `services.json`).
`install.ps1` maakt voor zo'n server geen dienst aan maar draait `repos\<naam>\install\installeer-taak.ps1`
(taak en waakhond). De uurlijkse update stopt en start zo'n server via zijn poort en `Start-ScheduledTask`; de bewaking
geeft voor zijn route alleen alarm (de eigen waakhond herstart). Herstarten met de hand kan zonder beheerdersrechten:
`Stop-Process` op het proces van de poort, dan `Start-ScheduledTask <taaknaam>`.
## Een server toevoegen die niet op GitHub staat

Code in `C:\mcp\repos\<naam>`, geheimen in `C:\mcp\secrets\<naam>.json`, en een item in
`C:\mcp\secrets\services.local.json` in dezelfde vorm als `services.json`, zonder `repo` en `renderId`, met een
vrije poort (3110 en hoger) en een `route`. Daarna `install.ps1` opnieuw draaien.

## Beheertaak: herstarten zonder UAC (`beheer.mjs`)

De geplande taak **MCP beheer** (SYSTEM, bij opstarten en elke minuut, `beheer-installeren.ps1`) voert beheerdersklussen
uit die een gewone gebruiker (en dus een Claude-sessie) in een wachtrij zet. Geen vrije commando's, alleen:

- `node woonkamer/beheer.mjs vraag herstart|start|stop <dienst>`: diensten `mcp-<naam>`, `WhatsAppBridge1`,
  `WhatsAppBridge2`, `Tailscale`.
- `node woonkamer/beheer.mjs vraag script <naam> [argumenten]`: alleen een script uit `woonkamer/beheer/` dat in git
  staat en gelijk is aan `origin/main` (dus na PR en merge). Argumenten zonder shell-tekens. Zie `beheer/README.md`.

`vraag` wacht op de uitkomst (meestal binnen 5 tot 30 s) en geeft die als JSON; exitcode 0 = gelukt. Wachtrij
`C:\mcp\data\beheer\opdrachten`, uitkomsten `C:\mcp\data\beheer\uitkomst` (7 dagen), log `C:\mcp\logs\beheer.log`,
laatste ronde in `C:\ProgramData\mcp-beheer\hartslag.txt`. Uit: bestand `C:\mcp\data\beheer\uit`. Een wijziging in
`beheer.mjs` werkt vanaf de volgende minuut. Weghalen: `Unregister-ScheduledTask 'MCP beheer'` (als beheerder).

## Samenvoegen alleen met geslaagde tests (`hooks/merge-tests.mjs`)

Hook voor Claude Code op de pc. Hij onthoudt per repo de uitslag van elk testcommando (`npm test`, `node --test`, vitest,
jest, pytest, unittest) en weigert het samenvoegen van een PR (`gh pr merge`, `PUT …/pulls/N/merge` via curl,
PowerShell, een script in de opdracht of een los script zoals `node pr.mjs merge 8`, of een merge-tool van een
GitHub-koppeling) als:

- de laatste testuitslag van die repo fouten had (opheffen: herstellen en de tests opnieuw draaien);
- testen en samenvoegen in één commando staan, want dan is de uitslag nog niet gelezen;
- een controle of losse stap (ook met `continue-on-error`) op de laatste commit van de PR bij GitHub is mislukt; dit
  kan alleen als repo en nummer uit de opdracht te halen zijn.

Zonder testuitslag gaat de PR gewoon door, en een fout in de hook zelf houdt niets tegen. Alleen de laatste uitslag telt:
draai dus de hele testset, niet alleen het herstelde bestand. Samenvoegen op github.com zelf of een lokale `git merge` met
`git push` ziet de hook niet. Uitslagen en `hook.log` staan in `%USERPROFILE%\.claude\testuitslag` (anders: `TESTUITSLAG_MAP`).

Registreren in `%USERPROFILE%\.claude\settings.json`, naast bestaande hooks:

```json
"hooks": {
  "PreToolUse": [{ "matcher": "Bash|PowerShell|mcp__.*merge_pull_request", "hooks": [{ "type": "command", "command": "node C:/mcp/repos/nlgov/woonkamer/hooks/merge-tests.mjs", "timeout": 40 }] }],
  "PostToolUse": [{ "matcher": "Bash|PowerShell", "hooks": [{ "type": "command", "command": "node C:/mcp/repos/nlgov/woonkamer/hooks/merge-tests.mjs", "timeout": 20 }] }],
  "PostToolUseFailure": [{ "matcher": "Bash|PowerShell", "hooks": [{ "type": "command", "command": "node C:/mcp/repos/nlgov/woonkamer/hooks/merge-tests.mjs", "timeout": 20 }] }]
}
```

Uitzetten: deze drie regels weghalen.
