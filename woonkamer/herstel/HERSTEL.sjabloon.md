# Herstel van Pauls Claude-inrichting

Gemaakt: {{GEMAAKT}} (vanzelf, elke dag 05:10). Niet met de hand wijzigen: de volgende ronde overschrijft dit bestand.
Vaste tekst: `woonkamer/herstel/HERSTEL.sjabloon.md` in de repo NL-GOV-MCP. Losse aanvulling: Rondelogboek, naslag `herstel-aanvulling`.

Deze map bevat sleutels en is alleen voor Paul. Nooit delen.

## Wat waar staat

| Onderdeel | Weg na een crash van de woonkamer-pc? | Terug |
| --- | --- | --- |
| Gesprekken, projecten, skills, connectors, cloudtaken, Rondelogboek (naslag), Urenlogboek, Kantoorrol en andere artefacten | Nee, die staan bij claude.ai in Pauls account | niets doen; kopie van naslag en taken in `claude-cloud.zip`, skills in `claude-pc.zip` |
| MCP-servers en hun code | De pc-kopie wel, de code niet (GitHub, paulpavlnl) | `terugzetten.ps1` |
| Sleutels, wachtwoorden en aanmeldingen van de servers | Ja | `sleutels.zip` |
| Gegevens van de servers (`C:\mcp\data`) | Ja | `mcp-bestanden.zip` |
| WhatsApp-berichten en koppeling | Ja | `whatsapp.zip`; media in Google Drive, `Mijn computer/mcp` |
| Regels, instellingen, toestemmingen en geheugen van Claude Code | Ja | `claude-pc.zip` |
| Geplande taken en diensten van Windows | Ja | `windows.zip` |
| LisTARDIS, OneDrive, Google Drive, OneNote, mail | Nee, die staan online | aanmelden |

## Terugzetten op een nieuwe pc

Laat dit door Claude Code op de nieuwe pc doen, met de opdracht: "Lees HERSTEL.md in OneDrive, Claude\Herstel, en zet alles terug." Paul doet alleen de aanmeldingen.

1. **Windows 11 Pro**, gebruiker met de naam `pavan` (mapnaam `C:\Users\pavan`; veel paden gaan daarvan uit) en beheerdersrechten.
2. **Aanmelden:** OneDrive zakelijk (paul@paulvanlange.nl) met de map op `E:\OneDrive - Advocatenpraktijk` en OneDrive privé op `E:\OneDrive`. Is er geen schijf E, maak dan een partitie of een virtuele schijf met die letter. Zet deze map op "Altijd behouden op dit apparaat". Installeer de Claude-app en meld aan.
3. **Tailscale** (nodig, anders kloppen alle connectoradressen niet): op login.tailscale.com de oude `woonkamer` verwijderen, op de nieuwe pc Tailscale aanmelden met hetzelfde account en de pc `woonkamer` noemen. Het adres moet worden: `{{HOST}}`. Funnel staat al toe voor dit account; vraagt Tailscale er toch om, dan de getoonde link openen.
4. **Als administrator:** `powershell -ExecutionPolicy Bypass -File "{{DOEL}}\terugzetten.ps1"`. Dat pakt de kopie uit, installeert de programma's, haalt de repo's op, en zet de diensten, Funnel en geplande taken neer. Opnieuw draaien kan.
5. **Office en OneNote** (klassieke apps) installeren en aanmelden: nodig voor de connectors OneNote en Alimentatie en voor Transcriberen in Word. Daarna de notitieblokken openen.
6. **Google Drive voor desktop** (paul@pavl.nl): `C:\mcp` koppelen, en `E:\OneDrive - Advocatenpraktijk\Downloads` als Paul dat weer wil. WhatsApp-media terughalen uit `Mijn computer/mcp/repos/whatsapp/...` naar dezelfde mappen onder `store`.
7. **Claude-app:** de taken uit `claude-pc.zip` (`.claude\scheduled-tasks`) opnieuw aanmaken in de app; map `C:\mcp` toevoegen; bij Instellingen, Code aanzetten: "Use this computer from your phone and claude.ai" en "Keep this computer awake for Remote Control". Lokale MCP's: `claude-json-mcpServers.json` en `app\...\claude_desktop_config.json` als voorbeeld. De tabbladen- en Chrome-extensie opnieuw aanmelden; het nieuwe deviceId in naslag `plekken` zetten.
8. **Whisper-modellen** (6 GB) staan niet in de kopie: `repos\spraak\scripts\modellen-downloaden.ps1 large-v3-turbo`.
9. **Controle:** `node C:\mcp\repos\nlgov\woonkamer\woonkamer.mjs status` (als beheerder) en `C:\mcp\data\bewaking\status.json`. Elke server hoort lokaal en publiek "ok" te geven. Daarna per connector in claude.ai één leesactie.

Wat dan nog misgaat:
- **WhatsApp** `logged_out`: opnieuw koppelen met de QR-code (`C:\mcp\CLAUDE.md`, "WhatsApp opnieuw koppelen"). Draai nooit de oude en de nieuwe pc tegelijk met dezelfde koppeling.
- **Mail** weigert: opnieuw aanmelden met de tool `mail_aanmelden` (paul, hotmail) of een app-wachtwoord (pavl, gmail).
- **Zivver** is niet ingelogd: het bewaarde wachtwoord is alleen op de oude pc te lezen; eenmalig `repos\zivver\scripts\zivver-inloggen.ps1`.
- **GitHub** weigert: het token in `secrets\git-credentials` is verlopen; één keer `git clone` van een eigen repo met aanmelden in de browser, daarna `install.ps1` opnieuw.
- **Connector in claude.ai** geeft niets terwijl de server goed is: adres vergelijken met `CONNECTOR-ADRESSEN.md`.
- **Oude pc bestaat nog:** eerst daar de diensten stoppen.

Alleen één onderdeel kwijt (map gewist, instelling stuk)? Haal dat ene bestand uit de zip; OneDrive bewaart ook oude versies van elke zip (rechtsklik, versiegeschiedenis).

## Inhoud van de kopie

{{INHOUD}}

Python-omgevingen staan in `C:\ProgramData\mcp-omgevingen` en logs in `C:\ProgramData\mcp-logs`, met een koppeling (junction) op de oude plek in `C:\mcp`; `terugzetten.ps1` bouwt de omgevingen opnieuw op en maakt de koppelingen. Adressen en paden blijven gelijk.

Niet in de kopie, met opzet: Python-omgevingen, programma's en modellen die opnieuw te downloaden zijn, WhatsApp-media (Google Drive), geluidsopnames, logs en de aanmelding van Claude zelf.

## MCP-servers

Uitleg per server: `INSTALLEREN.md` of `README.md` in de repo. Hoe alles samenhangt: `C:\mcp\CLAUDE.md` (in `mcp-bestanden.zip`) en `woonkamer/README.md` in NL-GOV-MCP. Verkeer: claude.ai, Tailscale Funnel `https://{{HOST}}`, dienst `mcp-proxy` (poort 8080), server.

{{SERVERS}}

## Repo's

{{REPOS}}

## Windows-diensten

{{DIENSTEN}}

## Geplande taken van Windows

{{TAKEN}}

## Programma's

{{PROGRAMMAS}}

## Claude: regels, toestemmingen en skills

- Regels: `C:\Users\pavan\.claude\CLAUDE.md`, voor de pc `C:\mcp\CLAUDE.md`; dezelfde regels in Rondelogboek, naslag `regels-claude-code`.
- Vaste toestemmingen (automodus en rechten): `C:\Users\pavan\.claude\settings.json`; wat Paul heeft toegestaan staat in naslag `toestemming`.
- Eigen skills op deze pc: {{SKILLS}}.

## Naslag, connectors en cloudtaken bij claude.ai

Laatst opgehaald: {{CLOUDSTAND}} (wekelijkse taak `herstel-cloudkopie` in de Claude-app). Volledige teksten in `claude-cloud.zip`.

- Rondelogboek (naslag): https://claude.ai/artifact/2jXshCXSUgmoP1hntKFGUR
- Urenlogboek: https://claude.ai/artifact/SS7KbCZFqzqW4hSXrvhnXZ
- Kantoorrol: https://claude.ai/artifact/H6SSyYRiNXaF9z3sTRnqTr
- Overige artefacten: naslag `plekken`.

### Connectors

{{CONNECTORS}}

### Cloudtaken

{{CLOUDTAKEN}}

## Aanvulling

{{AANVULLING}}
