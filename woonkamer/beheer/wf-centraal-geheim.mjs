// Geheimen voor de dienst mcp-wf-centraal (01-01-2027).
//
// Draait als SYSTEM via de beheertaak, omdat alleen SYSTEM C:\mcp\secrets mag lezen. Neemt
// WORKFLOWY_API_KEY (en WORKFLOWY_API_BASE, als die er is) over uit secrets\workflowy.json.
// Dat bestand blijft ongewijzigd. Drukt nooit een sleutel af.
//
// Starten: node woonkamer/beheer.mjs vraag script wf-centraal-geheim.mjs
import fs from 'node:fs';
import path from 'node:path';

const map = path.join(process.env.MCP_ROOT || 'C:\\mcp', 'secrets');
const lees = (f) => { try { return JSON.parse(fs.readFileSync(path.join(map, f), 'utf8')); } catch { return {}; } };
const bron = lees('workflowy.json'), doel = lees('wf-centraal.json');
for (const k of ['WORKFLOWY_API_KEY', 'WORKFLOWY_API_BASE']) if (bron[k]) doel[k] = bron[k];
if (!doel.WORKFLOWY_API_KEY) { console.log(JSON.stringify({ ok: false, fout: 'WORKFLOWY_API_KEY staat niet in workflowy.json' })); process.exit(1); }
fs.writeFileSync(path.join(map, 'wf-centraal.json'), JSON.stringify(doel, null, 2));
console.log(JSON.stringify({ ok: true, velden: Object.keys(doel) }));
