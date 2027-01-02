#!/usr/bin/env node
/**
 * Waakhond voor de woonkamer-pc (draait elke 2 minuten als SYSTEM, via C:\mcp\install\funnel-bewaking.ps1).
 *
 * 1. Diensten: elke route achter de proxy moet lokaal antwoorden (HTTP < 500). Twee keer achter elkaar
 *    niet → dienst herstarten (hoogstens eens per 10 minuten per dienst). Proxy zelf eerst.
 * 2. Funnel en Tailscale: de Funnel-relays van buitenaf (publieke DNS) en `tailscale status`.
 *    Gaat het mis, dan per netwerkadapter (met standaardroute) testen of controlplane.tailscale.com
 *    bereikbaar is. Werkt een adapter niet terwijl een andere wel werkt: die adapter herstarten
 *    (hoogstens eens per 15 minuten). Daarna, of anders, Tailscale herstarten (hoogstens eens per 5 minuten).
 *    Aanleiding: 26/27-11-2026 hing de USB-adapter, Tailscale raakte uitgelogd en Tailscale herstarten hielp niet.
 * 3. Alarm: duurt een storing (Funnel of een dienst) 15 minuten of langer, dan één melding via de
 *    projecttaak (C:\mcp\data\claude-taken\taak.json, zelfde route als het voorfilter Claude-taken),
 *    herhaald na 6 uur als hij er nog is. Na herstel een korte melding "opgelost".
 * 4. WhatsApp: beide bridges moeten zelf melden dat ze met WhatsApp verbonden zijn (/api/health). Zo niet, dan
 *    een eigen alarm (los van 3, zelfde termijnen) met de oorzaak. Geen herstart: de bridge verbindt zelf opnieuw,
 *    en bij een geweigerde versie of een verbroken koppeling helpt herstarten niet.
 *    Aanleiding: 21/22-12-2026 weigerde WhatsApp de oude clientversie (405) terwijl dienst en poort goed waren.
 *
 * 5. Google Drive (back-up van C:\mcp en weg voor WhatsApp-bestanden): draait Drive, is C:\mcp gekoppeld en beweegt de
 *    wachtrij? Zo niet: eerst Drive herstarten (taak DriveHerstart, drive-herstart.ps1), pas als dat niet helpt één
 *    melding aan Claude via de projecttaak (lukt die niet: in de LisTARDIS-Inbox). Elk uur een proefbestand (data\bewaking\drive-proef.txt) dat echt in Drive moet
 *    aankomen; na 3 uur niet aangekomen = storing. Aanleiding: 18 tot 23-12-2026 hing de wachtrij zonder dat iemand het zag.
 *
 * Droog (niets herstarten, niets afvuren): --droog of WOONKAMER_BEWAKING_DROOG=1.
 * Uit: bestand C:\mcp\data\bewaking\uit (dan alleen meten en loggen).
 * Exitcode 0 altijd (de oude ps1 herstartte bij exitcode 1 zelf Tailscale; dat doet dit script nu zelf).
 */
import https from "node:https";
import http from "node:http";
import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { meldListardis } from "../scripts/meld-listardis.mjs";
import { instellingen as listardis } from "./meldingen.mjs";

const ROOT = process.env.MCP_ROOT || "C:\\mcp";
const HOST = process.env.WOONKAMER_HOST || "woonkamer.tail122f37.ts.net";
const LOG = path.join(ROOT, "logs", "funnel-bewaking.log");
const MAP = path.join(ROOT, "data", "bewaking");
const STAAT = path.join(MAP, "staat.json");
const STATUS = path.join(MAP, "status.json");
const TAAK = path.join(ROOT, "data", "claude-taken", "taak.json");
const SPRAAK_TOEZICHT = path.join(ROOT, "data", "spraak", "partijen", "toezicht.json");
const TS = "C:\\Program Files\\Tailscale\\tailscale.exe";
const PROXY = process.env.WOONKAMER_PROXY || "http://127.0.0.1:8080";
const DROOG = process.argv.includes("--droog") || process.env.WOONKAMER_BEWAKING_DROOG === "1";
const UIT = fs.existsSync(path.join(MAP, "uit"));
const MIN = 60_000;

/** route → [health-pad, dienst]. Health-pad null: elke HTTP-status < 500 telt als "antwoordt". */
export const ROUTES = {
  "/nlgov": ["/health", "mcp-nlgov"],
  "/workflowy": ["/healthz", "mcp-workflowy"],
  "/studie": ["/healthz", "mcp-studie"],
  "/verwijzing": ["/healthz", "mcp-verwijzing"],
  "/chromebook": ["/health", "mcp-chromebook"],
  "/mail": ["/health", "mcp-mail"],
  "/eboekhouden": ["/healthz", "mcp-eboekhouden"],
  "/garmin": ["/health", "mcp-garmin"],
  "/rvr": ["/health", "mcp-rvr"],
  "/spraak": ["/health", "mcp-spraak"],
  "/whatsapp": [null, "mcp-whatsapp"],
  "/onenote": [null, null], // geplande taak OneNoteConnector met eigen waakhond: alleen alarm
  "/alimentatie": ["/healthz", null], // geplande taak AlimentatieConnector met eigen waakhond: alleen alarm
  "/zivver": ["/healthz", "mcp-zivver"],
  "/portaal": ["/health", "mcp-portaal"],
  "/wf-centraal": ["/healthz", "mcp-wf-centraal"],
};

/** WhatsApp-bridges: naam, poort en map (de sleutel voor de bridge staat in store/.bridge-token). */
const BRIDGES = [
  { naam: "zakelijk", dienst: "WhatsAppBridge1", poort: 8082, map: "whatsapp-mcp" },
  { naam: "privé", dienst: "WhatsAppBridge2", poort: 8081, map: "whatsapp-mcp-2" },
];

const nu = () => Date.now();
const regels = [];
function log(t) { regels.push(`${new Date().toISOString()} ${t}`); }
function leesJson(f, d) { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } }
function ps(cmd) { return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", cmd], { encoding: "utf8", timeout: 90_000 }); }
function magOpnieuw(staat, sleutel, minuten) { const t = staat.acties?.[sleutel]; return !t || nu() - t >= minuten * MIN; }
function gedaan(staat, sleutel) { (staat.acties ||= {})[sleutel] = nu(); }

function haal(url, { host, timeout = 20_000, localAddress } = {}) {
  return new Promise((ok) => {
    const mod = url.startsWith("https") ? https : http;
    const req = mod.get(url, { timeout, localAddress, headers: host ? { host } : {} }, (x) => { x.resume(); ok(x.statusCode); });
    req.on("timeout", () => { req.destroy(); ok("timeout"); });
    req.on("error", (e) => ok(e.code || e.message));
  });
}

/** Elke route lokaal via de proxy. */
export async function controleerDiensten() {
  const uit = {};
  for (const [route, [pad]] of Object.entries(ROUTES)) {
    const s = await haal(`${PROXY}${route}${pad || "/"}`, { host: HOST });
    uit[route] = { status: s, goed: typeof s === "number" && s < 500 };
  }
  return uit;
}

/** Oordeel over het antwoord van /api/health van een bridge: { goed, oorzaak, advies }. */
export function beoordeelBridge(http, j) {
  if (typeof http !== "number") return { goed: false, oorzaak: `bridge antwoordt niet (${http})`, advies: "dienst en log van de bridge nakijken" };
  if (http === 401 || http === 403) return { goed: false, oorzaak: `bridge weigert de sleutel (${http})`, advies: "store/.bridge-token vergelijken met de dienst" };
  if (j?.connected === true) return { goed: true };
  const code = j?.lastError?.code ? `, code ${j.lastError.code}` : "";
  if (j?.state === "outdated") return { goed: false, oorzaak: `WhatsApp weigert de clientversie${code}`, advies: "whatsmeow bijwerken en de bridge opnieuw bouwen; opnieuw koppelen helpt niet" };
  if (j?.state === "logged_out" || j?.state === "pairing" || j?.paired === false) return { goed: false, oorzaak: `koppeling met de telefoon verbroken${code}`, advies: "Paul moet de QR-code opnieuw scannen" };
  return { goed: false, oorzaak: `niet verbonden met WhatsApp (${j?.state || `HTTP ${http}`}${code})`, advies: "log van de bridge nakijken" };
}

async function controleerBridges() {
  const uit = {};
  for (const b of BRIDGES) {
    let http, j = null;
    try {
      const sleutel = fs.readFileSync(path.join(ROOT, "repos", "whatsapp", b.map, "whatsapp-bridge", "store", ".bridge-token"), "utf8").trim();
      const r = await fetch(`http://127.0.0.1:${b.poort}/api/health`, { headers: { Authorization: `Bearer ${sleutel}` }, signal: AbortSignal.timeout(10_000) });
      http = r.status;
      j = await r.json().catch(() => null);
    } catch (e) { http = e.cause?.code || e.code || e.name; }
    uit[b.naam] = { dienst: b.dienst, ...beoordeelBridge(http, j) };
  }
  return uit;
}

/**
 * Google Drive voor desktop (paul@pavl.nl): staat C:\\mcp nog gekoppeld en beweegt de wachtrij? Leest alleen de lokale
 * administratie van Drive. stand ({ eerste, sinds }) onthoudt hoe lang dezelfde stap vooraan staat (18-12-2026: de rij
 * hing vijf dagen op één stap en groeide tot 26.114 stappen, zonder melding).
 */
export function beoordeelDrive(m, stand, t = nu()) {
  if (m.fout) return { goed: false, oorzaak: m.fout };
  if (!m.draait) return { goed: false, herstart: true, oorzaak: "Google Drive draait niet" };
  if (!m.gekoppeld) return { goed: false, oorzaak: "C:\\mcp is niet meer gekoppeld aan Google Drive" };
  if (!m.wachtrij || stand.eerste !== m.eerste) { stand.eerste = m.eerste; stand.sinds = t; }
  const uren = (t - stand.sinds) / (60 * MIN);
  if (m.wachtrij >= 50 && uren >= 2) return { goed: false, herstart: true, wachtrij: m.wachtrij, oorzaak: `de wachtrij van Google Drive staat stil sinds ${tijd(stand.sinds)} (${m.wachtrij} stappen)` };
  // Proefbestand: komt een gewijzigd bestand echt aan? Ziet ook een lus op één bestand (23-12-2026: spraak.log), waarbij
  // de wachtrij klein blijft en beweegt terwijl de rest niet aan de beurt komt.
  if (m.proef && !m.proef.aangekomen && t - m.proef.geschreven >= 3 * 60 * MIN) return { goed: false, herstart: true, wachtrij: m.wachtrij, oorzaak: `een proefbestand van ${tijd(m.proef.geschreven)} is niet in Google Drive aangekomen` };
  return { goed: true, wachtrij: m.wachtrij, ...(m.proef ? { proef: m.proef.aangekomen ? "aangekomen" : "onderweg", proef_van: new Date(m.proef.geschreven).toISOString() } : {}) };
}

/** Nieuw proefbestand nodig: het bestaat nog niet, of het vorige is aangekomen en minstens een uur oud. */
export const proefVernieuwen = (proef, t = nu()) => !proef || (proef.aangekomen && t - proef.geschreven >= 60 * MIN);

/**
 * Wat te doen met Google Drive: "herstart" (na 6 minuten storing, één keer per storing, alleen als dat kan helpen),
 * "melden" (30 minuten na de herstart nog stuk, of 15 minuten stuk als herstarten niet helpt; één keer per storing) of null.
 */
export function driveStap(dr, drive, t = nu()) {
  if (drive.goed) { delete dr.begin; delete dr.herstart_om; delete dr.gemeld; return null; }
  dr.begin ||= t;
  if (drive.herstart && !dr.herstart_om) {
    if (t - dr.begin < 6 * MIN) return null;
    dr.herstart_om = t;
    return "herstart";
  }
  if (dr.gemeld) return null;
  return dr.herstart_om ? (t - dr.herstart_om >= 30 * MIN ? "melden" : null) : (t - dr.begin >= 15 * MIN ? "melden" : null);
}

const PROEF = path.join(ROOT, "data", "bewaking", "drive-proef.txt");

async function meetDrive() {
  const basis = process.env.WOONKAMER_DRIVEFS || "C:\\Users\\pavan\\AppData\\Local\\Google\\DriveFS";
  const account = process.env.WOONKAMER_DRIVE_ACCOUNT || "109683539328808782730"; // paul@pavl.nl
  try {
    const draait = execFileSync("tasklist.exe", ["/FI", "IMAGENAME eq GoogleDriveFS.exe", "/NH"], { encoding: "utf8", timeout: 20_000 }).includes("GoogleDriveFS");
    if (!draait) return { draait };
    const { DatabaseSync } = await import("node:sqlite");
    const lees = (f, sql) => { const db = new DatabaseSync(path.join(basis, f), { readOnly: true }); try { return db.prepare(sql).get(); } finally { db.close(); } };
    const root = lees("root_preference_sqlite.db", `select count(*) c from roots where account_token='${account}' and lower(last_seen_absolute_path)='c:\\mcp'`);
    const rij = lees(path.join(account, "mirror_metadata_sqlite.db"), "select count(*) c, min(id) a from operations");
    let proef = null;
    if (fs.existsSync(PROEF)) {
      const inDrive = lees(path.join(account, "mirror_metadata_sqlite.db"), "select max(modified_date) d from items where local_title='drive-proef.txt' and id not like 'local%' and trashed=0 and is_tombstone=0");
      const geschreven = Math.floor(fs.statSync(PROEF).mtimeMs);
      proef = { geschreven, aangekomen: (inDrive.d || 0) >= geschreven - 1000 };
    }
    return { draait, gekoppeld: root.c > 0, wachtrij: rij.c, eerste: rij.a, proef };
  } catch (e) { return { fout: `administratie van Google Drive niet leesbaar (${String(e.message).slice(0, 80)})` }; }
}

/**
 * Alarmstand van één soort storing. stand ({ storing_sinds, alarm_om }) wordt bijgewerkt; het antwoord zegt wat er
 * te melden is: "alarm" (15 minuten of langer, daarna elke 6 uur), "opgelost" (na een eerder alarm) of null.
 */
export function alarmStap(stand, stuk, t = nu()) {
  if (stuk) {
    stand.storing_sinds ||= t;
    if (t - stand.storing_sinds < 15 * MIN) return null;
    return !stand.alarm_om || t - stand.alarm_om >= 6 * 60 * MIN ? "alarm" : null;
  }
  return stand.storing_sinds && stand.alarm_om ? "opgelost" : null;
}

/** toezicht.json van de dienst mcp-spraak → storingen en wat de waakhond zelf kan doen (dienst, verwerker, word). */
export function beoordeelSpraak(t, nuMs = nu()) {
  if (!t) return { lopend: 0, storingen: [], acties: [] };
  const oud = nuMs - t.tijd * 1000;
  if (t.lopend && oud > 6 * MIN) return { lopend: t.lopend, storingen: [`de dienst mcp-spraak meldt al ${Math.round(oud / MIN)} min geen stand terwijl er een map loopt`], acties: ["dienst"] };
  if (oud > 6 * MIN) return { lopend: 0, storingen: [], acties: [] };
  const acties = [];
  if (t.storingen.some((s) => /Word hangt/.test(s))) acties.push("word");
  if (t.storingen.some((s) => /uitwerken staat stil/.test(s))) acties.push("verwerker");
  if (t.storingen.some((s) => /ophalen uit Dropbox staat \d+ min stil/.test(s))) acties.push("dienst");
  return { lopend: t.lopend, storingen: t.storingen, acties };
}

/** Funnel-relays van buitenaf, zoals de oude funnel-bewaking.mjs. */
async function controleerFunnel() {
  const r = new dns.Resolver(); r.setServers(["8.8.8.8", "1.1.1.1"]);
  const ips = await new Promise((ok) => r.resolve4(HOST, (e, a) => ok(e ? [] : a)));
  const fout = [];
  for (const ip of ips) {
    let goed = false;
    for (let i = 0; i < 3 && !goed; i++) {
      const s = await new Promise((ok) => https.get({ host: ip, servername: HOST, headers: { host: HOST }, path: "/nlgov/health", timeout: 20000 }, (x) => { x.resume(); ok(x.statusCode); }).on("timeout", function () { this.destroy(); }).on("error", (e) => ok(e.code || e.message)));
      goed = s === 200;
    }
    if (!goed) fout.push(ip);
  }
  return { relays: ips.length, fout };
}

function tailscaleStaat() {
  try { return JSON.parse(execFileSync(TS, ["status", "--json"], { encoding: "utf8", timeout: 30_000 })).BackendState || "?"; }
  catch (e) { return `fout: ${String(e.message).slice(0, 80)}`; }
}

/** IPv4-adapters met een standaardroute, elk getest tegen controlplane.tailscale.com. */
async function testAdapters() {
  let lijst = [];
  try {
    const js = ps("$r = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Select -Expand ifIndex -Unique; Get-NetIPAddress -AddressFamily IPv4 | ? { $_.InterfaceIndex -in $r -and (Get-NetAdapter -InterfaceIndex $_.InterfaceIndex -ErrorAction SilentlyContinue).Status -eq 'Up' -and $_.IPAddress -notlike '169.254.*' } | Select InterfaceAlias,IPAddress | ConvertTo-Json -Compress");
    lijst = [].concat(JSON.parse(js || "[]"));
  } catch (e) { log(`adapters lezen mislukt: ${String(e.message).slice(0, 100)}`); }
  for (const a of lijst) {
    const s = await haal("https://controlplane.tailscale.com/key?v=148", { timeout: 10_000, localAddress: a.IPAddress });
    a.goed = s === 200; a.status = s;
  }
  return lijst;
}

/** Vaste slotzin bij elke storing die naar Claude gaat (Paul, 02-01-2027: één melding als iets niet lukt). */
export const MELD_PAUL = "Lukt het herstel niet, stuur Paul dan één korte pushmelding (tool PushNotification, onder 200 tekens, gewone taal: wat werkt niet, heeft hij er last van) en zet dezelfde tekst in het gesprek; zonder vraag of kaart en niet in LisTARDIS. Lukt het wel, meld dan niets.";

/** Storing naar Claude (projecttaak); lukt dat niet, dan naar de LisTARDIS-Inbox. Geeft { ok, route, fout? }; gooit nooit. */
export async function meldClaude({ titel, notitie }, { vuurFn = vuur, meldFn = meldListardis, inst = () => listardis(ROOT) } = {}) {
  try { await vuurFn(`${titel}. ${notitie} ${MELD_PAUL}`); return { ok: true, route: "Claude-taak" }; }
  catch (e) {
    const m = await meldFn({ titel, notitie, instellingen: inst() });
    return { ok: m.ok, route: "LisTARDIS", fout: m.ok ? undefined : `${String(e.message).slice(0, 80)}; ${m.fout}` };
  }
}

async function vuur(tekst) {
  const cfg = leesJson(TAAK, null);
  if (!cfg?.url || !cfg?.token) throw new Error("taak.json ontbreekt of is onvolledig");
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, "anthropic-version": "2023-06-01", "anthropic-beta": "experimental-cc-routine-2026-04-01", "content-type": "application/json" },
    body: JSON.stringify({ text: tekst }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`fire ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

const tijd = (ms) => new Date(ms).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

async function main() {
  fs.mkdirSync(MAP, { recursive: true });
  const staat = leesJson(STAAT, {});
  staat.fouten ||= {};
  const doe = !DROOG && !UIT;

  // 1. Diensten
  const diensten = await controleerDiensten();
  const allesStuk = Object.values(diensten).every((d) => !d.goed);
  for (const [route, d] of Object.entries(diensten)) {
    const reeks = d.goed ? 0 : (staat.fouten[route] || 0) + 1;
    staat.fouten[route] = reeks;
    if (d.goed) continue;
    const dienst = allesStuk ? "mcp-proxy" : ROUTES[route][1];
    log(`dienst ${route} antwoordt niet (${d.status}), ${reeks}e keer`);
    if (reeks < 2 || !dienst) continue;
    if (!magOpnieuw(staat, dienst, 10)) continue;
    if (doe) { try { ps(`Restart-Service ${dienst} -Force`); log(`${dienst} herstart`); } catch (e) { log(`${dienst} herstart mislukt: ${String(e.message).slice(0, 100)}`); } }
    else log(`zou ${dienst} herstarten`);
    gedaan(staat, dienst);
    if (allesStuk) break;
  }

  // 2. Funnel en Tailscale
  const funnel = await controleerFunnel();
  const ts = tailscaleStaat();
  const funnelGoed = funnel.relays > 0 && funnel.fout.length === 0 && ts === "Running";
  log(`relays ${funnel.relays}, fout: ${funnel.fout.join(" ") || "geen"}, tailscale ${ts}`);
  let adapters = null;
  if (!funnelGoed && !allesStuk) {
    adapters = await testAdapters();
    log(`adapters: ${adapters.map((a) => `${a.InterfaceAlias}=${a.goed ? "goed" : a.status}`).join(", ") || "geen"}`);
    const goed = adapters.filter((a) => a.goed), stuk = adapters.filter((a) => !a.goed);
    let adapterHerstart = false;
    if (goed.length && stuk.length) {
      for (const a of stuk) {
        const k = `adapter:${a.InterfaceAlias}`;
        if (!magOpnieuw(staat, k, 15)) continue;
        if (doe) { try { ps(`Restart-NetAdapter -Name '${a.InterfaceAlias.replace(/'/g, "''")}' -Confirm:$false`); log(`adapter ${a.InterfaceAlias} herstart`); adapterHerstart = true; } catch (e) { log(`adapter ${a.InterfaceAlias} herstart mislukt: ${String(e.message).slice(0, 100)}`); } }
        else log(`zou adapter ${a.InterfaceAlias} herstarten`);
        gedaan(staat, k);
      }
    }
    const tsWacht = goed.length ? 5 : 15; // zonder internet niet elke 5 minuten
    if (adapterHerstart || magOpnieuw(staat, "tailscale", tsWacht)) {
      if (doe) {
        if (adapterHerstart) await new Promise((r) => setTimeout(r, 15_000));
        try { ps("Restart-Service Tailscale -Force"); log("Tailscale herstart"); } catch (e) { log(`Tailscale herstart mislukt: ${String(e.message).slice(0, 100)}`); }
      } else log("zou Tailscale herstarten");
      gedaan(staat, "tailscale");
    }
  }

  // 3. Alarm bij een storing van 15 minuten of langer
  const problemen = [];
  if (!funnelGoed) problemen.push(`Funnel/Tailscale (tailscale ${ts}, relays ${funnel.relays}, fout ${funnel.fout.length})`);
  for (const [route, d] of Object.entries(diensten)) if (!d.goed) problemen.push(`${route} antwoordt lokaal niet (${d.status})`);
  if (problemen.length) {
    staat.storing_sinds ||= nu();
    const duur = nu() - staat.storing_sinds;
    const herhaal = staat.alarm_om && nu() - staat.alarm_om >= 6 * 60 * MIN;
    if (duur >= 15 * MIN && (!staat.alarm_om || herhaal)) {
      const tekst = `MCP-storing woonkamer-pc sinds ${tijd(staat.storing_sinds)} (waakhond, automatisch). ` +
        `Problemen: ${problemen.join("; ")}. ` +
        (adapters ? `Adapters: ${adapters.map((a) => `${a.InterfaceAlias}=${a.goed ? "goed" : a.status}`).join(", ")}. ` : "") +
        `De waakhond heeft zelf herstel geprobeerd (zie C:\\mcp\\logs\\funnel-bewaking.log). ` +
        `Start een beheersessie in C:\\mcp op de woonkamer-pc om het te herstellen; zie C:\\mcp\\CLAUDE.md (storing 26/27-11-2026). Verwijder niets. ${MELD_PAUL}`;
      if (doe) { try { await vuur(tekst); staat.alarm_om = nu(); log(`alarm verstuurd: ${problemen.length} probleem/problemen`); } catch (e) { log(`alarm mislukt: ${String(e.message).slice(0, 150)}`); } }
      else { log(`zou alarm sturen: ${tekst.slice(0, 160)}`); }
    }
  } else if (staat.storing_sinds) {
    if (staat.alarm_om) {
      const tekst = `MCP-storing woonkamer-pc opgelost om ${tijd(nu())} (begon ${tijd(staat.storing_sinds)}). Geen actie nodig; zie C:\\mcp\\logs\\funnel-bewaking.log.`;
      if (doe) { try { await vuur(tekst); log("opgelost gemeld"); } catch (e) { log(`opgelost-melding mislukt: ${String(e.message).slice(0, 150)}`); } }
      else log("zou opgelost melden");
    }
    delete staat.storing_sinds; delete staat.alarm_om;
  }

  // 4. WhatsApp-bridges: eigen alarmstand, zodat een lange WhatsApp-storing een andere storing niet verbergt
  const whatsapp = await controleerBridges();
  const wa = (staat.whatsapp ||= {});
  const waStuk = Object.entries(whatsapp).filter(([, b]) => !b.goed);
  for (const [naam, b] of waStuk) log(`whatsapp ${naam}: ${b.oorzaak}`);
  const stap = alarmStap(wa, waStuk.length > 0);
  if (stap) {
    const tekst = stap === "alarm"
      ? `WhatsApp-storing woonkamer-pc sinds ${tijd(wa.storing_sinds)} (waakhond, automatisch). ` +
        waStuk.map(([naam, b]) => `${naam} (${b.dienst}): ${b.oorzaak}; ${b.advies}.`).join(" ") +
        ` Daar komen mogelijk geen berichten binnen. Start een beheersessie in C:\\mcp op de woonkamer-pc; zie C:\\mcp\\CLAUDE.md (WhatsApp-bridges, 22-12-2026). Verwijder niets. ${MELD_PAUL}`
      : `WhatsApp-storing woonkamer-pc opgelost om ${tijd(nu())} (begon ${tijd(wa.storing_sinds)}). Geen actie nodig.`;
    if (doe) { try { await vuur(tekst); if (stap === "alarm") wa.alarm_om = nu(); log(`whatsapp ${stap} gemeld`); } catch (e) { log(`whatsapp-melding mislukt: ${String(e.message).slice(0, 150)}`); } }
    else log(`zou whatsapp ${stap} melden: ${tekst}`);
  }
  if (!waStuk.length) delete staat.whatsapp;

  // 5. Google Drive (back-up van C:\\mcp en WhatsApp-bestanden): eerst Drive herstarten, helpt dat niet dan één melding aan Claude (reserve: LisTARDIS)
  const dr = (staat.drive ||= {});
  const gemeten = await meetDrive();
  const drive = beoordeelDrive(gemeten, (dr.rij ||= {}));
  if (doe && gemeten.gekoppeld && proefVernieuwen(gemeten.proef)) { try { fs.writeFileSync(PROEF, `Proefbestand van de waakhond (woonkamer/bewaking.mjs): komt dit in Google Drive aan?\n${new Date().toISOString()}\n`); } catch (e) { log(`drive: proefbestand niet geschreven: ${String(e.message).slice(0, 80)}`); } }
  if (!drive.goed) log(`drive: ${drive.oorzaak}`);
  const drStap = driveStap(dr, drive);
  if (drStap === "herstart") {
    if (doe) { try { ps("Start-ScheduledTask DriveHerstart -ErrorAction Stop"); log("drive: Google Drive herstart"); } catch (e) { log(`drive: herstart mislukt: ${String(e.message).slice(0, 100)}`); } }
    else log("zou Google Drive herstarten");
  } else if (drStap === "melden") {
    const titel = `Google Drive op de woonkamer-pc werkt niet goed: ${drive.oorzaak}`;
    const notitie = `Sinds ${tijd(dr.begin)}.${dr.herstart_om ? ` Drive is om ${tijd(dr.herstart_om)} vanzelf opnieuw opgestart; dat hielp niet.` : ""} C:\\mcp en nieuwe WhatsApp-bestanden komen nu niet in Drive. Uitleg voor een beheersessie: C:\\mcp\\CLAUDE.md, Google Drive (23-12-2026). Niets loskoppelen of verwijderen.`;
    if (doe) { const m = await meldClaude({ titel, notitie }); if (m.ok) dr.gemeld = nu(); log(`drive: melding ${m.ok ? `via ${m.route}` : `mislukt: ${m.fout}`}`); }
    else log(`zou aan Claude melden: ${titel} | ${notitie}`);
  }

  // 6. Spraak, mapverwerking (Dropbox-map uitwerken): de dienst schrijft elke minuut wat er stilstaat; hier herstellen en melden
  const sp = (staat.spraak ||= {});
  const spraak = beoordeelSpraak(leesJson(SPRAAK_TOEZICHT, null));
  for (const o of spraak.storingen) log(`spraak: ${o}`);
  for (const actie of spraak.acties) {
    if (!magOpnieuw(staat, `spraak-${actie}`, 20)) continue;
    const cmd = { dienst: "Restart-Service mcp-spraak -Force -ErrorAction Stop", verwerker: "Start-ScheduledTask OpnameVerwerker -ErrorAction Stop",
      word: "Get-CimInstance Win32_Process -Filter \"Name='WINWORD.EXE'\" | Where-Object { $_.CommandLine -like '*\\data\\spraak\\opnames\\*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" }[actie];
    if (doe) { try { ps(cmd); gedaan(staat, `spraak-${actie}`); log(`spraak: herstel ${actie} gedaan`); } catch (e) { log(`spraak: herstel ${actie} mislukt: ${String(e.message).slice(0, 120)}`); } }
    else log(`zou spraak herstellen: ${actie}`);
  }
  const spStap = alarmStap(sp, spraak.storingen.length > 0);
  if (spStap) {
    const tekst = spStap === "alarm"
      ? `Spraak, mapverwerking op de woonkamer-pc hapert sinds ${tijd(sp.storing_sinds)} (waakhond, automatisch): ${spraak.storingen.join("; ")}.${spraak.acties.length ? ` Zelf geprobeerd: ${spraak.acties.join(", ")}.` : ""} Stand: tool map_status van de connector Spraak; uitleg C:\\mcp\\CLAUDE.md (Spraak, bestand uit een gesprek). Verwijder niets. ${MELD_PAUL}`
      : `Spraak, mapverwerking loopt weer sinds ${tijd(nu())} (haperde vanaf ${tijd(sp.storing_sinds)}). Geen actie nodig.`;
    if (doe) {
      try { await vuur(tekst); log(`spraak ${spStap} gemeld`); }
      catch (e) { const m = await meldListardis({ titel: tekst.slice(0, 120), notitie: tekst, instellingen: listardis(ROOT) }); log(`spraak ${spStap}: taak mislukt (${String(e.message).slice(0, 80)}), LisTARDIS ${m.ok ? "gelukt" : `mislukt: ${m.fout}`}`); }
      if (spStap === "alarm") sp.alarm_om = nu();
    } else log(`zou spraak ${spStap} melden: ${tekst}`);
  }
  if (!spraak.storingen.length) delete staat.spraak;

  const status = { tijd: new Date().toISOString(), droog: DROOG, uit: UIT, spraak, funnel: { ...funnel, tailscale: ts, goed: funnelGoed }, diensten, whatsapp: { bridges: whatsapp, storing_sinds: wa.storing_sinds ? new Date(wa.storing_sinds).toISOString() : null, alarm_om: wa.alarm_om ? new Date(wa.alarm_om).toISOString() : null }, drive: { ...drive, storing_sinds: dr.begin ? new Date(dr.begin).toISOString() : null }, adapters, storing_sinds: staat.storing_sinds ? new Date(staat.storing_sinds).toISOString() : null, alarm_om: staat.alarm_om ? new Date(staat.alarm_om).toISOString() : null };
  if (!DROOG) { fs.writeFileSync(STAAT, JSON.stringify(staat, null, 1)); fs.writeFileSync(STATUS, JSON.stringify(status, null, 1)); }
  else console.log(JSON.stringify(status, null, 1));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); } catch (e) { log(`fout: ${e.stack || e}`); }
  if (DROOG) console.log(regels.join("\n"));
  else try { fs.appendFileSync(LOG, regels.join("\n") + "\n"); } catch {}
  process.exit(0);
}
