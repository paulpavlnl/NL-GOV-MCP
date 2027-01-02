#!/usr/bin/env node
/**
 * Meldingen uit GitHub-workflows voor de LisTARDIS-Inbox. De workflows (e-Boekhouden, WhatsApp, Alimentatie, Overheidsdata)
 * zetten een bericht als meldingen/<sleutel>.json op de tak `meldingen` van hun repo; dit script brengt ze over naar dezelfde
 * tak van NL-GOV-MCP. Daar haalt de taak "Portaal bijwerken" ze op voor de database van het Portaal; deze pc schrijft niet
 * zelf in LisTARDIS (Paul 02-01-2027). Draait elk uur mee met `woonkamer.mjs update`; los: node meldingen.mjs
 *
 * Stand: data/meldingen/gedaan.json (elke melding één keer; mislukt = volgend uur opnieuw).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { meldListardis } from "../scripts/meld-listardis.mjs";

export const REPOS = ["e-boekhouden-mcp", "whatsapp-mcp", "alimentatie-mcp"]; // NL-GOV-MCP staat al op de goede tak

/** Berichten van één repo: [{ sleutel, titel, notitie }], of null als de tak niet op te halen is. */
function lees(map, repo) {
  const git = (...a) => spawnSync("git", a, { cwd: map, encoding: "utf8", timeout: 120_000, windowsHide: true });
  const ref = `refs/meldingen/${repo}`;
  if (git("fetch", "--quiet", "--no-tags", `https://github.com/paulpavlnl/${repo}.git`, `+refs/heads/meldingen:${ref}`).status !== 0) return null;
  const uit = [];
  for (const f of git("ls-tree", "-r", "--name-only", ref, "meldingen/").stdout.split("\n").filter((x) => x.endsWith(".json"))) {
    try { const m = JSON.parse(git("show", `${ref}:${f}`).stdout); if (m.titel) uit.push({ sleutel: `${repo}/${f}`, titel: String(m.titel), notitie: String(m.notitie ?? "") }); } catch { /* geen geldig bericht */ }
  }
  return uit;
}

export async function verwerk({ root, log = console.log, leesFn = lees, meldFn = meldListardis }) {
  const map = join(root, "data", "meldingen"), stand = join(map, "gedaan.json"), git = join(map, "git");
  mkdirSync(git, { recursive: true });
  spawnSync("git", ["init", "--quiet", "--bare"], { cwd: git, windowsHide: true });
  let gedaan = {};
  try { gedaan = JSON.parse(readFileSync(stand, "utf8")); } catch { /* eerste keer */ }
  let goed = true;
  for (const repo of REPOS) {
    const berichten = leesFn(git, repo);
    if (!berichten) { goed = false; log(`meldingen: tak meldingen van ${repo} niet opgehaald`); continue; }
    for (const b of berichten) {
      if (gedaan[b.sleutel]) continue;
      const r = await meldFn({ titel: b.titel, notitie: b.notitie });
      log(`meldingen: ${b.sleutel} ${r.ok ? `klaargezet voor LisTARDIS (${r.id ?? "ok"})` : `mislukt: ${r.fout}`}`);
      if (!r.ok) { goed = false; continue; }
      gedaan[b.sleutel] = { id: r.id ?? null, tijd: new Date().toISOString() };
      writeFileSync(stand, JSON.stringify(gedaan, null, 1));
    }
  }
  return goed;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = (await verwerk({ root: process.env.MCP_ROOT || "C:\\mcp" })) ? 0 : 1;
