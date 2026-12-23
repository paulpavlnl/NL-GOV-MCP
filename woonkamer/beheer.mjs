#!/usr/bin/env node
// Beheertaak: voert beheerdersklussen uit zonder UAC.
//
// De geplande taak "MCP beheer" (SYSTEM) start elke minuut `node beheer.mjs run`. Die kijkt
// 55 s lang elke 2 s in C:\mcp\data\beheer\opdrachten naar opdrachtbestanden (*.json), voert
// alleen opdrachten uit de vaste lijst hieronder uit en schrijft de uitkomst naar
// C:\mcp\data\beheer\uitkomst\<id>.json en C:\mcp\logs\beheer.log. Geen vrije commando's.
//
// Opdracht geven (als gewone gebruiker, wacht op de uitkomst):
//   node beheer.mjs vraag herstart mcp-workflowy
//   node beheer.mjs vraag start|stop <dienst>
//   node beheer.mjs vraag script <naam.ps1|naam.mjs> [argumenten...]
//
// Toegestaan:
//   herstart/start/stop  diensten mcp-<naam>, WhatsAppBridge1, WhatsAppBridge2, Tailscale
//   script               alleen een bestand uit woonkamer/beheer/ in deze repo dat in git staat
//                        en gelijk is aan origin/main (dus via PR en merge binnengekomen).
//                        Argumenten alleen letters, cijfers en . _ - : \ / (geen shell).
// Uit: bestand C:\mcp\data\beheer\uit (opdrachten blijven dan liggen).

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.MCP_ROOT || 'C:\\mcp';
const MAP = path.join(ROOT, 'data', 'beheer');
const OPDRACHTEN = path.join(MAP, 'opdrachten');
const UITKOMST = path.join(MAP, 'uitkomst');
const LOG = path.join(ROOT, 'logs', 'beheer.log');
// Buiten C:\mcp: Google Drive synchroniseert die map en brak elke 2 s een upload af (23-12-2026).
const HARTSLAG = path.join(process.env.ProgramData || 'C:\\ProgramData', 'mcp-beheer', 'hartslag.txt');
const HIER = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HIER, '..');
const SCRIPTMAP = path.join(HIER, 'beheer');

const DIENSTEN_VAST = new Set(['WhatsAppBridge1', 'WhatsAppBridge2', 'Tailscale']);
const ACTIES = new Set(['herstart', 'start', 'stop', 'script']);
const VEILIG_ARG = /^[\w.:\\\/-]{0,200}$/;
const SCRIPT_NAAM = /^[a-z0-9][a-z0-9-]{0,60}\.(ps1|mjs)$/;
const MAX_UITVOER = 8000;

export function dienstToegestaan(naam) {
  return typeof naam === 'string' && (/^mcp-[a-z0-9-]{1,40}$/.test(naam) || DIENSTEN_VAST.has(naam));
}

// Controleert een opdracht zonder iets uit te voeren. Geeft {ok, fout?, opdracht?}.
export function controleer(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { ok: false, fout: 'geen object' };
  if (!ACTIES.has(o.actie)) return { ok: false, fout: `actie niet toegestaan: ${o.actie}` };
  const args = o.argumenten ?? [];
  if (!Array.isArray(args) || args.length > 10 || !args.every((a) => typeof a === 'string' && VEILIG_ARG.test(a))) {
    return { ok: false, fout: 'argumenten niet toegestaan' };
  }
  if (o.actie === 'script') {
    if (!SCRIPT_NAAM.test(o.doel || '')) return { ok: false, fout: `scriptnaam niet toegestaan: ${o.doel}` };
    return { ok: true, opdracht: { actie: 'script', doel: o.doel, argumenten: args } };
  }
  if (!dienstToegestaan(o.doel)) return { ok: false, fout: `dienst niet toegestaan: ${o.doel}` };
  if (args.length) return { ok: false, fout: 'diensten nemen geen argumenten' };
  return { ok: true, opdracht: { actie: o.actie, doel: o.doel, argumenten: [] } };
}

function log(regel) {
  try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${regel}\n`); } catch {}
}

function draai(cmd, args, timeoutMs) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs, windowsHide: true, cwd: REPO });
  const uit = `${r.stdout || ''}${r.stderr ? `\n[stderr]\n${r.stderr}` : ''}`.trim();
  return { code: r.status, fout: r.error ? r.error.message : null, uitvoer: uit.length > MAX_UITVOER ? `${uit.slice(0, MAX_UITVOER)}\n[ingekort]` : uit };
}

function git(...args) {
  return spawnSync('git', ['-c', `safe.directory=${REPO.replace(/\\/g, '/')}`, ...args], { cwd: REPO, encoding: 'utf8', windowsHide: true });
}

// Script moet in git staan en gelijk zijn aan origin/main.
export function scriptGoedgekeurd(naam) {
  const rel = `woonkamer/beheer/${naam}`;
  const vol = path.join(SCRIPTMAP, naam);
  if (!fs.existsSync(vol)) return `script bestaat niet: ${rel}`;
  if (git('ls-files', '--error-unmatch', rel).status !== 0) return `script staat niet in git: ${rel}`;
  if (git('cat-file', '-e', `origin/main:${rel}`).status !== 0) return `script staat niet op origin/main: ${rel}`;
  if (git('diff', '--quiet', 'origin/main', '--', rel).status !== 0) return `script wijkt af van origin/main: ${rel}`;
  return null;
}

function voerUit(o) {
  if (o.actie === 'script') {
    const bezwaar = scriptGoedgekeurd(o.doel);
    if (bezwaar) return { ok: false, fout: bezwaar };
    const vol = path.join(SCRIPTMAP, o.doel);
    const r = o.doel.endsWith('.ps1')
      ? draai('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', vol, ...o.argumenten], 10 * 60_000)
      : draai(process.execPath, [vol, ...o.argumenten], 10 * 60_000);
    return { ok: r.code === 0 && !r.fout, code: r.code, fout: r.fout, uitvoer: r.uitvoer };
  }
  const cmdlet = { herstart: 'Restart-Service', start: 'Start-Service', stop: 'Stop-Service' }[o.actie];
  const ps = `$ErrorActionPreference='Stop'; ${cmdlet} -Name '${o.doel}' -Force; Start-Sleep 2; (Get-Service -Name '${o.doel}').Status.ToString()`;
  const r = draai('powershell.exe', ['-NoProfile', '-Command', ps], 3 * 60_000);
  return { ok: r.code === 0 && !r.fout, code: r.code, fout: r.fout, status: r.code === 0 ? r.uitvoer.split(/\r?\n/).pop() : undefined, uitvoer: r.code === 0 ? undefined : r.uitvoer };
}

function verwerk(bestand) {
  const id = path.basename(bestand, '.json');
  const bezig = `${bestand}.bezig`;
  try { fs.renameSync(bestand, bezig); } catch { return; } // al opgepakt
  let ruw;
  try { ruw = JSON.parse(fs.readFileSync(bezig, 'utf8')); } catch (e) { ruw = null; }
  const c = controleer(ruw);
  const begin = new Date();
  let uitkomst;
  if (!c.ok) {
    uitkomst = { id, ok: false, geweigerd: true, fout: c.fout };
  } else {
    log(`${id} start ${c.opdracht.actie} ${c.opdracht.doel} ${c.opdracht.argumenten.join(' ')}`.trim());
    uitkomst = { id, ...c.opdracht, ...voerUit(c.opdracht) };
  }
  uitkomst.begin = begin.toISOString();
  uitkomst.eind = new Date().toISOString();
  fs.writeFileSync(path.join(UITKOMST, `${id}.json`), JSON.stringify(uitkomst, null, 2));
  fs.rmSync(bezig, { force: true });
  log(`${id} ${uitkomst.ok ? 'ok' : uitkomst.geweigerd ? 'GEWEIGERD' : 'FOUT'} ${uitkomst.fout || uitkomst.status || ''}`.trim());
}

function zorgMappen() {
  for (const m of [MAP, OPDRACHTEN, UITKOMST]) fs.mkdirSync(m, { recursive: true });
}

async function run() {
  zorgMappen();
  try { fs.mkdirSync(path.dirname(HARTSLAG), { recursive: true }); } catch {}
  const eind = Date.now() + 55_000;
  while (Date.now() < eind) {
    if (!fs.existsSync(path.join(MAP, 'uit'))) {
      for (const f of fs.readdirSync(OPDRACHTEN).filter((f) => /^[\w-]{1,80}\.json$/.test(f)).sort()) {
        try { verwerk(path.join(OPDRACHTEN, f)); } catch (e) { log(`${f} FOUT ${e.message}`); }
      }
    }
    try { fs.writeFileSync(HARTSLAG, new Date().toISOString()); } catch {} // alleen een levensteken
    await new Promise((r) => setTimeout(r, 2000));
  }
  // oude uitkomsten (> 7 dagen) opruimen
  for (const f of fs.readdirSync(UITKOMST)) {
    const p = path.join(UITKOMST, f);
    try { if (Date.now() - fs.statSync(p).mtimeMs > 7 * 864e5) fs.rmSync(p); } catch {}
  }
}

async function vraag([actie, doel, ...argumenten]) {
  const c = controleer({ actie, doel, argumenten });
  if (!c.ok) { console.error(`Niet toegestaan: ${c.fout}`); process.exit(2); }
  zorgMappen();
  const id = `${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 8)}`;
  const tmp = path.join(OPDRACHTEN, `${id}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(c.opdracht));
  fs.renameSync(tmp, path.join(OPDRACHTEN, `${id}.json`));
  const doelbestand = path.join(UITKOMST, `${id}.json`);
  const tot = Date.now() + 15 * 60_000;
  while (Date.now() < tot) {
    if (fs.existsSync(doelbestand)) {
      await new Promise((r) => setTimeout(r, 200));
      const u = JSON.parse(fs.readFileSync(doelbestand, 'utf8'));
      console.log(JSON.stringify(u, null, 2));
      process.exit(u.ok ? 0 : 1);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  let hart = '?';
  try { hart = fs.readFileSync(HARTSLAG, 'utf8'); } catch {}
  console.error(`Geen uitkomst binnen 15 minuten (laatste hartslag beheertaak: ${hart}). Opdracht ${id} ligt nog klaar.`);
  process.exit(3);
}

const [, , cmd, ...rest] = process.argv;
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (cmd === 'run') await run();
  else if (cmd === 'vraag') await vraag(rest);
  else { console.error('Gebruik: node beheer.mjs run | vraag <herstart|start|stop|script> <doel> [argumenten]'); process.exit(2); }
}
