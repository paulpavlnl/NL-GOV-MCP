// Workflowy-export voor de overzetting naar LisTARDIS (20-12-2026).
//
// Draait als SYSTEM via de beheertaak, omdat alleen SYSTEM de Workflowy-sleutel in
// C:\mcp\secrets\workflowy.json mag lezen. Haalt één keer GET /nodes-export op (alleen lezen)
// en schrijft het antwoord naar C:\mcp\data\listardis\workflowy-export.json, leesbaar voor
// pavan. Drukt nooit de sleutel af, alleen aantallen.
//
// Starten: node woonkamer/beheer.mjs vraag script workflowy-export.mjs
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.env.MCP_ROOT || 'C:\\mcp';
const geheim = JSON.parse(fs.readFileSync(path.join(ROOT, 'secrets', 'workflowy.json'), 'utf8'));
const sleutel = geheim.WORKFLOWY_API_KEY;
if (!sleutel) { console.log(JSON.stringify({ ok: false, fout: 'WORKFLOWY_API_KEY ontbreekt' })); process.exit(1); }
const BASE = geheim.WORKFLOWY_API_BASE || 'https://beta.workflowy.com/api/v1';

const res = await fetch(`${BASE}/nodes-export`, { headers: { Authorization: `Bearer ${sleutel}`, Accept: 'application/json' } });
if (!res.ok) { console.log(JSON.stringify({ ok: false, status: res.status })); process.exit(1); }
const tekst = await res.text();
const data = JSON.parse(tekst);
const lijst = data?.nodes || data?.items || (Array.isArray(data) ? data : []);

const map = path.join(ROOT, 'data', 'listardis');
fs.mkdirSync(map, { recursive: true });
const doel = path.join(map, 'workflowy-export.json');
fs.writeFileSync(`${doel}.tmp`, tekst);
fs.renameSync(`${doel}.tmp`, doel);
console.log(JSON.stringify({ ok: true, bestand: doel, nodes: lijst.length, bytes: tekst.length, tijd: new Date().toISOString() }));
