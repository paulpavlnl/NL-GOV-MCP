# Herstelkopie van de Claude-inrichting

Doel (Paul, 25-12-2026): na een crash van de woonkamer-pc alles op een andere pc terugzetten, ook de sleutels.

- Plek: `E:\OneDrive - Advocatenpraktijk\Claude\Herstel` (alleen Paul heeft toegang): `HERSTEL.md` (beschrijving, met actuele lijsten),
  `CONNECTOR-ADRESSEN.md`, `terugzetten.ps1` en `kopie\*.zip`.
- `herstel.mjs`: maakt dat, elke dag 05:10 via de geplande taak **Claude herstelkopie** (SYSTEM). Schrijft alleen zips die veranderd zijn;
  een bron met minder dan de helft van de vorige bestanden overschrijft de oude kopie niet. Twee rondes fout: melding aan Claude via de projecttaak (lukt die niet: in de LisTARDIS-Inbox).
- Na een wijziging meteen bijwerken: `node woonkamer/beheer.mjs vraag script herstel-kopie.ps1 draai`.
- Controle (uitpakken met `terugzetten.ps1 -AlleenUitpakken` en vergelijken): dezelfde opdracht met `controle`.
- `HERSTEL.sjabloon.md`: de vaste tekst. `windows-stand.ps1`: taken, diensten, programma's.
- Naslag, connectors en cloudtaken kan een script niet ophalen: de wekelijkse taak `herstel-cloudkopie` in de Claude-app zet ze in
  `C:\mcp\data\herstel\cloud`, met `cloud.mjs` (weigert een lege of gehalveerde lijst).
- Stand: `C:\mcp\data\herstel\status.json`; log: `C:\mcp\logs\herstel.log`. Terug: taak uitschakelen en de merge terugdraaien.
