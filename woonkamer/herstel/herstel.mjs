#!/usr/bin/env node
/**
 * Herstelkopie van Pauls Claude-inrichting: maakt HERSTEL.md en zip-bestanden (met sleutels, keuze Paul 25-12-2026)
 * in OneDrive, zodat alles na een crash op een andere pc terug te zetten is. Draait als SYSTEM (C:\mcp\secrets is
 * afgeschermd). Toont en logt nooit geheimen, alleen namen en aantallen.
 *
 *   node herstel.mjs            kopie en document bijwerken (alleen gewijzigde zips worden geschreven)
 *   node herstel.mjs controle   de zips uit OneDrive uitpakken in een tijdelijke map en vergelijken
 *
 * Plek: E:\OneDrive - Advocatenpraktijk\Claude\Herstel (HERSTEL_DOEL). Stand: C:\mcp\data\herstel\status.json.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, globSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { leesJson, publiekeUrl, services } from "../woonkamer.mjs";
import { meldClaude } from "../bewaking.mjs";

const HIER = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.MCP_ROOT || "C:\\mcp";
const THUIS = process.env.HERSTEL_THUIS || "C:\\Users\\pavan";
const DOEL = process.env.HERSTEL_DOEL || "E:\\OneDrive - Advocatenpraktijk\\Claude\\Herstel";
const WERK = process.env.HERSTEL_WERK || join(process.env.ProgramData || "C:\\ProgramData", "mcp-herstel");
const DATA = process.env.HERSTEL_DATA || join(ROOT, "data", "herstel");
const STATUS = join(DATA, "status.json");
const MB = 1024 * 1024;

const fouten = [];
const nu = () => new Date().toLocaleString("sv-SE", { timeZone: "Europe/Amsterdam" });
function log(m) {
  console.log(m);
  try { appendFileSync(join(ROOT, "logs", "herstel.log"), `${nu()} ${m}\n`); } catch { /* geen log */ }
}
const draai = (cmd, args, opties = {}) => spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, timeout: 300_000, maxBuffer: 64 * MB, ...opties });

const MAP_OVERSLAAN = new Set(["node_modules", ".git", ".venv", "__pycache__", ".pytest_cache", "logs", "tmp", "dist"]);
/** Alle bestanden onder een map als relatieve paden; `mag(rel)` false slaat een bestand of map over. */
export function bestanden(map, mag = () => true, maxMB = 25, basis = map) {
  const uit = [];
  let items;
  try { items = readdirSync(map, { withFileTypes: true }); } catch { fouten.push(`niet leesbaar: ${map}`); return uit; }
  for (const i of items) {
    const p = join(map, i.name), rel = relative(basis, p);
    if (i.isSymbolicLink()) continue;
    if (i.isDirectory()) { if (!MAP_OVERSLAAN.has(i.name) && !i.name.startsWith(".venv") && mag(rel)) uit.push(...bestanden(p, mag, maxMB, basis)); }
    else if (i.isFile() && mag(rel)) {
      try { if (statSync(p).size <= maxMB * MB) uit.push(rel); } catch { /* net verdwenen */ }
    }
  }
  return uit;
}

/** Kopieert bestanden naar de werkmap; een bestand dat even bezet is, telt als fout en stopt de rest niet. */
function neem(van, lijst, naar) {
  for (const rel of lijst) {
    const d = join(naar, rel);
    try { mkdirSync(dirname(d), { recursive: true }); copyFileSync(join(van, rel), d); } catch (e) {
      if (e.code !== "ENOENT") fouten.push(`niet gekopieerd: ${join(van, rel)} (${e.code})`);
    }
  }
}
function schrijf(pad, tekst) { mkdirSync(dirname(pad), { recursive: true }); writeFileSync(pad, tekst, "utf8"); }

const alles = (map, basis = map) => readdirSync(map, { withFileTypes: true }).flatMap((i) => (i.isDirectory() ? alles(join(map, i.name), basis) : [relative(basis, join(map, i.name))]));
/** Vingerafdruk van een map: per bestand de inhoud, zonder tijden. */
export function vinger(map) {
  const h = createHash("sha256"), per = {};
  for (const rel of alles(map).sort()) {
    per[rel] = createHash("sha256").update(readFileSync(join(map, rel))).digest("hex");
    h.update(`${rel}\0${per[rel]}\n`);
  }
  return { hash: h.digest("hex"), per };
}

// ---------------------------------------------------------------- onderdelen
const DATA_OVERSLAAN = /^(ms-playwright|uv-python|whisper-modellen|verwijzing-cache|beheer|bewaking|herstel)($|\\)|^spraak\\(opnames|taken|taken-lokaal|word-profiel|meting)($|\\)/;

const onderdelen = {
  /** Alle sleutels. proxy-warm.json maakt de proxy zelf opnieuw. */
  sleutels(w) { neem(join(ROOT, "secrets"), bestanden(join(ROOT, "secrets"), (r) => r !== "proxy-warm.json"), join(w, "secrets")); },

  /** Losse bestanden onder C:\mcp die niet in een repo staan. */
  "mcp-bestanden"(w) {
    neem(ROOT, ["CLAUDE.md"], w);
    neem(join(ROOT, "data"), bestanden(join(ROOT, "data"), (r) => !DATA_OVERSLAAN.test(r), 60), join(w, "data"));
    for (const m of ["install", "tools", "listardis", ".claude", "scripts"]) {
      if (existsSync(join(ROOT, m))) neem(join(ROOT, m), bestanden(join(ROOT, m), (r) => !/\.exe$/i.test(r) && !/^(gb|rs|ebverken|download)($|\\)/.test(r), 15), join(w, m));
    }
  },

  /** Per repo: bestanden buiten git (o.a. .env) en commits of wijzigingen die nog niet op GitHub staan. */
  "repos-buiten-git"(w) {
    for (const { naam, dir } of repos()) {
      const g = (...a) => draai("git", ["-c", "safe.directory=*", "-C", dir, ...a]);
      const los = (g("ls-files", "--others", "-z").stdout || "").split("\0").filter(Boolean).map((x) => x.replaceAll("/", "\\"));
      neem(dir, los.filter((r) => !r.split("\\").some((d) => MAP_OVERSLAAN.has(d) || d.startsWith(".venv") || /^store/.test(d))
        && !/\.(exe|log|db|pyc)$/i.test(r) && existsSync(join(dir, r)) && statSync(join(dir, r)).size < 15 * MB), join(w, naam));
      const verschil = g("diff", "HEAD", "--binary").stdout;
      if (verschil) schrijf(join(w, naam, "NIET-GECOMMIT.patch"), verschil);
      if (g("log", "--oneline", "HEAD", "--not", "--remotes").stdout) {
        const b = join(w, naam, "NIET-GEPUSHT.bundle");
        mkdirSync(dirname(b), { recursive: true });
        if (g("bundle", "create", b, "HEAD", "--not", "--remotes").status !== 0) fouten.push(`bundle mislukt: ${naam}`);
      }
    }
  },

  /** Berichten en koppeling van beide bridges (kopie via SQLite, dus ook goed terwijl ze draaien). Media: Google Drive. */
  async whatsapp(w) {
    for (const m of ["whatsapp-mcp", "whatsapp-mcp-2"]) {
      const store = join(ROOT, "repos", "whatsapp", m, "whatsapp-bridge", "store"), naar = join(w, m, "store");
      mkdirSync(naar, { recursive: true });
      for (const f of readdirSync(store, { withFileTypes: true }).filter((x) => x.isFile())) {
        if (/\.db-(wal|shm|journal)$/.test(f.name)) continue;
        if (!f.name.endsWith(".db")) { neem(store, [f.name], naar); continue; }
        try { const db = new DatabaseSync(join(store, f.name), { readOnly: true }); await backup(db, join(naar, f.name)); db.close(); } catch (e) { fouten.push(`whatsapp ${m} ${f.name}: ${e.message}`); }
      }
    }
  },
  "whatsapp-programma"(w) {
    for (const m of ["whatsapp-mcp", "whatsapp-mcp-2"]) neem(join(ROOT, "repos", "whatsapp", m, "whatsapp-bridge"), ["whatsapp-bridge.exe"], join(w, m));
  },

  /** Claude op deze pc: regels, instellingen, geheugen, geplande taken van de app, skills, app-configuratie. */
  "claude-pc"(w) {
    const c = join(THUIS, ".claude");
    neem(c, ["CLAUDE.md", "settings.json", "settings.local.json"], join(w, ".claude"));
    neem(join(c, "scheduled-tasks"), bestanden(join(c, "scheduled-tasks")), join(w, ".claude", "scheduled-tasks"));
    for (const m of globSync("*/memory", { cwd: join(c, "projects") })) neem(join(c, "projects", m), bestanden(join(c, "projects", m)), join(w, ".claude", "projects", m));
    const cj = leesJson(join(THUIS, ".claude.json"), {});
    schrijf(join(w, "claude-json-mcpServers.json"), JSON.stringify(cj.mcpServers ?? {}, null, 2));
    for (const a of globSync("*/claude_desktop_config.json", { cwd: join(THUIS, "AppData", "Local", "Claude-Data") })) {
      neem(join(THUIS, "AppData", "Local", "Claude-Data"), [a], join(w, "app"));
      for (const s of globSync(`${dirname(a)}/rpm/*/*/*`, { cwd: join(THUIS, "AppData", "Local", "Claude-Data") })) {
        const p = join(THUIS, "AppData", "Local", "Claude-Data", s);
        const naam = globSync("skills/*", { cwd: p })[0];
        if (naam && statSync(p).isDirectory()) neem(p, bestanden(p), join(w, "skills", naam.split(/[\\/]/).pop()));
      }
    }
    const cb = join(THUIS, "mcp-lokaal", "chromebook-lokaal");
    if (existsSync(cb)) neem(cb, bestanden(cb), join(w, "chromebook-lokaal"));
    neem("C:\\Users\\Public", ["onedrive-nachtwacht.ps1"], join(w, "public"));
  },

  /** Naslag, connectors en cloudtaken van claude.ai; de wekelijkse taak "herstel-cloudkopie" zet ze klaar. */
  "claude-cloud"(w) { const c = join(DATA, "cloud"); if (existsSync(c)) neem(c, bestanden(c), w); },

  /** Geplande taken, diensten, Tailscale en programmaversies. */
  windows(w) {
    // terugzetten.ps1 haalt hiermee ook repo's op die na het schrijven van dat script zijn gemaakt.
    schrijf(join(w, "repos.json"), JSON.stringify(eigenRepos(repos().map(({ naam, dir }) => ({ naam, remotes: draai("git", ["-c", "safe.directory=*", "-C", dir, "remote", "-v"]).stdout || "" }))), null, 1));
    const r = draai("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HIER, "windows-stand.ps1"), "-Uit", w]);
    if (r.status !== 0) fouten.push(`windows-stand: ${(r.stderr || r.stdout || "").slice(0, 300)}`);
  },
};

/** Uit "git remote -v": map onder repos en de repo onder paulpavlnl; zonder eigen repo weggelaten. */
export function eigenRepos(lijst) {
  return lijst.map(({ naam, remotes }) => ({ map: naam, repo: /github\.com\/paulpavlnl\/([\w.-]+?)(?:\.git)?\s/.exec(remotes)?.[1] })).filter((x) => x.repo);
}
function repos() {
  const r = join(ROOT, "repos");
  return [...readdirSync(r).filter((n) => n !== "whatsapp"), "whatsapp\\whatsapp-mcp", "whatsapp\\whatsapp-mcp-2", "whatsapp\\mcp-lokaal"]
    .map((naam) => ({ naam, dir: join(r, naam) })).filter((x) => existsSync(join(x.dir, ".git")));
}

// ---------------------------------------------------------------- document
export function vulSjabloon(tekst, waarden) {
  return tekst.replace(/\{\{(\w+)\}\}/g, (_, k) => { if (!(k in waarden)) throw new Error(`sjabloon: ${k} onbekend`); return waarden[k]; });
}
const tabel = (kop, rijen) => [`| ${kop.join(" | ")} |`, `|${kop.map(() => " --- ").join("|")}|`, ...rijen.map((r) => `| ${r.map((c) => String(c ?? "").replace(/\s*\r?\n\s*/g, " ").replaceAll("|", "\\|")).join(" | ")} |`)].join("\n");

function document(werk, stand) {
  const w = join(werk, "windows"), host = leesJson(join(ROOT, "secrets", "config.json"), {}).host;
  const lees = (f) => { try { return readFileSync(f, "utf8").replace(/^\uFEFF/, "").trim(); } catch { return ""; } };
  const json = (f) => { try { const j = JSON.parse(lees(f)); return Array.isArray(j) ? j : [j]; } catch { return []; } };
  const url = (s) => {
    const k = s.env?.MCP_KEY_FILE ? lees(s.env.MCP_KEY_FILE.replace("${ROOT}", ROOT)) : "";
    return k ? `https://${host}${s.route}/mcp/${k}` : publiekeUrl(s, host);
  };
  // Doorgifte in de proxy (woonkamer/doorgifte.mjs): adressen voor Gemini Enterprise, authenticatie "Geen".
  const dg = leesJson(join(ROOT, "data", "doorgifte.json"), {});
  const gemini = ["composio", "listardis", "tipuapp"].filter((n) => dg[n]).map((n) => `\n## Gemini Enterprise: ${n}\nhttps://${host}/${n}/mcp/${dg[n]}\n`).join("");
  const copilotSleutel = lees(join(ROOT, "data", "portaal", "copilot-sleutel.txt"));
  const copilot = copilotSleutel ? `\n## Portaal voor Copilot (authenticatie Geen)\nhttps://${host}/portaal/copilot/${copilotSleutel}\n` : "";
  const repoRijen = repos().map(({ naam, dir }) => {
    const g = (...a) => (draai("git", ["-c", "safe.directory=*", "-C", dir, ...a]).stdout || "").trim();
    const remotes = g("remote", "-v").split("\n").filter((x) => x.includes("(fetch)")).map((x) => x.replace(/\s*\(fetch\)/, "").replace(/\s+/, ": ").replace(/\/\/[^/@]*@/, "//")).join("; ");
    return [`repos\\${naam}`, remotes || "GEEN GitHub-repo; code zit in repos-buiten-git.zip", g("branch", "--show-current"), g("rev-parse", "--short", "HEAD")];
  });
  const cloud = join(DATA, "cloud");
  const datum = (f) => { try { return new Date(statSync(f).mtimeMs).toLocaleDateString("nl-NL", { timeZone: "Europe/Amsterdam" }); } catch { return "nog niet gemaakt"; } };
  const skills = join(werk, "claude-pc", "skills");
  return {
    "HERSTEL.md": vulSjabloon(readFileSync(join(HIER, "HERSTEL.sjabloon.md"), "utf8"), {
      GEMAAKT: nu(), HOST: host ?? "?", DOEL,
      INHOUD: tabel(["Bestand", "Bestanden", "MB", "Laatst gewijzigd"], Object.entries(stand.zips).map(([n, z]) => [`kopie\\${n}.zip`, z.aantal, (z.bytes / MB).toFixed(1), z.gewijzigd])),
      REPOS: tabel(["Map onder C:\\mcp", "GitHub", "Tak", "Commit"], repoRijen),
      SERVERS: tabel(["Server", "Poort", "Pad", "Draait als"], services.map((s) => [s.titel, s.port, s.route, s.taak || s.name === "onenote" ? `geplande taak ${s.taak || "OneNoteConnector"}` : `dienst mcp-${s.name}`])),
      DIENSTEN: tabel(["Dienst", "Start", "Stand"], json(join(w, "diensten.json")).map((d) => [d.Name, d.StartMode, d.State])),
      TAKEN: tabel(["Taak", "Account", "Stand", "Doet"], json(join(w, "taken.json")).map((t) => [t.Naam, t.Account, t.Stand, t.Actie])),
      PROGRAMMAS: tabel(["Programma", "Versie"], json(join(w, "programmas.json")).map((p) => [p.Naam, p.Versie])),
      SKILLS: existsSync(skills) ? readdirSync(skills).sort().join(", ") : "geen gevonden",
      CLOUDSTAND: datum(join(cloud, "naslag.jsonl")),
      CLOUDTAKEN: lees(join(cloud, "cloudtaken.md")) || "Nog niet opgehaald.",
      CONNECTORS: lees(join(cloud, "connectors.md")) || "Nog niet opgehaald.",
      AANVULLING: lees(join(cloud, "herstel-aanvulling.md")) || "Geen.",
    }),
    "CONNECTOR-ADRESSEN.md": `# Connectoradressen met sleutel\n\nVoor claude.ai, Instellingen, Connectors. Alleen nodig als het adres of een sleutel is veranderd, of als een connector weg is.\n\n${services.filter((s) => s.route).map((s) => `## ${s.titel}\n${url(s)}`).join("\n\n")}\n${gemini}${copilot}`,
  };
}

// ---------------------------------------------------------------- hoofdprogramma
function werkmap(naam) {
  const m = join(WERK, naam);
  rmSync(m, { recursive: true, force: true });
  mkdirSync(m, { recursive: true });
  // Alleen SYSTEM en Administrators, zoals C:\mcp\secrets.
  if (!process.env.HERSTEL_WERK && draai("icacls", [WERK, "/inheritance:r", "/grant:r", "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F"]).status !== 0) throw new Error("werkmap afschermen mislukt");
  return m;
}
const TAR = "C:\\Windows\\System32\\tar.exe";

async function maak() {
  if (!existsSync(dirname(DOEL))) throw new Error(`doelmap ontbreekt: ${dirname(DOEL)}`);
  const oud = leesJson(STATUS, {}), werk = werkmap("werk"), stand = { zips: {} };
  mkdirSync(join(DOEL, "kopie"), { recursive: true });
  mkdirSync(DATA, { recursive: true });
  for (const [naam, fn] of Object.entries(onderdelen)) {
    const map = join(werk, naam), zip = join(DOEL, "kopie", `${naam}.zip`), was = oud.zips?.[naam];
    mkdirSync(map, { recursive: true });
    try { await fn(map); } catch (e) { fouten.push(`${naam}: ${e.message}`); if (was) stand.zips[naam] = was; continue; }
    const { hash, per } = vinger(map), aantal = Object.keys(per).length;
    // Een bijna lege bron (kapotte schijf, map weg) mag een goede kopie niet overschrijven.
    if (!aantal) { if (naam !== "claude-cloud") fouten.push(`${naam}: niets gevonden`); if (was) stand.zips[naam] = was; continue; }
    if (was && existsSync(zip) && aantal < was.aantal / 2) { fouten.push(`${naam}: ${aantal} bestanden, was ${was.aantal}; oude kopie gehouden`); stand.zips[naam] = was; continue; }
    if (was?.hash === hash && existsSync(zip)) { stand.zips[naam] = was; continue; }
    const tmp = join(WERK, `${naam}.zip`);
    rmSync(tmp, { force: true });
    const r = draai(TAR, ["-a", "-c", "-f", tmp, "-C", map, "."]);
    if (r.status !== 0) { fouten.push(`${naam}: zip mislukt (${(r.stderr || "").slice(0, 200)})`); if (was) stand.zips[naam] = was; continue; }
    copyFileSync(tmp, zip);
    stand.zips[naam] = { hash, aantal, bytes: statSync(zip).size, gewijzigd: nu() };
    rmSync(tmp, { force: true });
    log(`${naam}: ${aantal} bestanden, ${(stand.zips[naam].bytes / MB).toFixed(1)} MB geschreven`);
  }
  for (const [f, tekst] of Object.entries(document(werk, stand))) writeFileSync(join(DOEL, f), tekst, "utf8");
  copyFileSync(join(HIER, "terugzetten.ps1"), join(DOEL, "terugzetten.ps1"));
  rmSync(werk, { recursive: true, force: true });
  // Naslag en cloudtaken komen van een wekelijkse Claude-taak: ouder dan 15 dagen = die taak hapert.
  const cloud = join(DATA, "cloud", "naslag.jsonl");
  if (existsSync(cloud) && Date.now() - statSync(cloud).mtimeMs > 15 * 864e5) fouten.push("naslag en cloudtaken zijn ouder dan 15 dagen (taak herstel-cloudkopie in de Claude-app)");
  const reeks = fouten.length ? (oud.reeks ?? 0) + 1 : 0;
  let gemeld = fouten.length ? oud.gemeld : null;
  if (reeks >= 2 && !gemeld) {
    const m = await meldClaude({ titel: "Herstelkopie Claude lukt niet volledig", notitie: `Sinds twee rondes: ${fouten.slice(0, 5).join("; ")}. Uitleg: C:\\mcp\\CLAUDE.md, Herstelkopie.` });
    if (m.ok) gemeld = nu();
  }
  schrijf(STATUS, JSON.stringify({ laatste: nu(), goed: !fouten.length, fouten, reeks, gemeld, doel: DOEL, zips: stand.zips, controle: oud.controle }, null, 1));
  log(`klaar: ${Object.keys(stand.zips).length} zips, ${fouten.length} fouten${fouten.length ? `: ${fouten.join("; ")}` : ""}`);
}

/** Zet de kopie terug in een lege proefmap met hetzelfde script als bij een crash, en vergelijkt. */
function controle() {
  const map = werkmap("proef"), status = leesJson(STATUS, {});
  for (const [naam, z] of Object.entries(status.zips ?? {})) {
    const uit = join(map, "los", naam);
    mkdirSync(uit, { recursive: true });
    if (draai(TAR, ["-x", "-f", join(DOEL, "kopie", `${naam}.zip`), "-C", uit]).status !== 0) { fouten.push(`${naam}: uitpakken mislukt`); continue; }
    const v = vinger(uit);
    if (v.hash !== z.hash) fouten.push(`${naam}: inhoud wijkt af van wat is weggeschreven`);
    log(`${naam}: ${Object.keys(v.per).length} van ${z.aantal} bestanden uitgepakt${v.hash === z.hash ? ", inhoud gelijk" : ""}`);
  }
  const doel = join(map, "mcp"), r = draai("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(DOEL, "terugzetten.ps1"), "-AlleenUitpakken", "-Root", doel, "-Thuis", join(map, "thuis")]);
  if (r.status !== 0) fouten.push(`terugzetten.ps1: ${(r.stderr || r.stdout).slice(0, 400)}`);
  // Elke sleutel van nu moet er staan, met dezelfde inhoud; JSON moet leesbaar zijn.
  let gelijk = 0, anders = [];
  for (const rel of bestanden(join(ROOT, "secrets"), (x) => x !== "proxy-warm.json")) {
    try {
      const t = readFileSync(join(doel, "secrets", rel));
      if (t.equals(readFileSync(join(ROOT, "secrets", rel)))) gelijk++; else anders.push(rel);
    } catch { fouten.push(`sleutelbestand ontbreekt na terugzetten: ${rel}`); }
  }
  for (const m of ["whatsapp-mcp", "whatsapp-mcp-2"]) {
    try {
      const db = new DatabaseSync(join(doel, "repos", "whatsapp", m, "whatsapp-bridge", "store", "messages.db"), { readOnly: true });
      const heel = Object.values(db.prepare("PRAGMA integrity_check").get())[0], n = db.prepare("SELECT COUNT(*) n FROM messages").get().n;
      db.close();
      log(`${m}: ${n} berichten, database ${heel}`);
      if (heel !== "ok") fouten.push(`${m}: database beschadigd`);
    } catch (e) { fouten.push(`${m}: ${e.message}`); }
  }
  log(`sleutels: ${gelijk} bestanden gelijk aan nu${anders.length ? `, sindsdien gewijzigd: ${anders.join(", ")}` : ""}`);
  rmSync(map, { recursive: true, force: true });
  schrijf(STATUS, JSON.stringify({ ...status, controle: { tijd: nu(), goed: !fouten.length, fouten } }, null, 1));
  log(`controle: ${fouten.length ? `FOUT: ${fouten.join("; ")}` : "goed"}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { if (process.argv[2] === "controle") controle(); else await maak(); } catch (e) { fouten.push(e.message); log(`FOUT ${e.stack}`); }
  process.exitCode = fouten.length ? 1 : 0;
}
