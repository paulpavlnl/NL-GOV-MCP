#!/usr/bin/env node
/**
 * Meldingen uit GitHub-workflows naar de LisTARDIS-Inbox. De workflows (e-Boekhouden, WhatsApp, Alimentatie, Overheidsdata)
 * zetten een bericht als meldingen/<sleutel>.json op de tak `meldingen` van hun repo; dit script haalt ze op en maakt de
 * taken aan met de gegevens die al op deze pc staan. Draait elk uur mee met `woonkamer.mjs update`; los: node meldingen.mjs
 *
 * Stand: data/meldingen/gedaan.json (elke melding één keer; mislukt = volgend uur opnieuw, met dezelfde clientRequestId).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { meldListardis } from "../scripts/meld-listardis.mjs";

export const REPOS = ["e-boekhouden-mcp", "whatsapp-mcp", "alimentatie-mcp", "NL-GOV-MCP"];

export function instellingen(root) {
  try { const j = JSON.parse(readFileSync(join(root, "secrets", "listardis.json"), "utf8")); if (j.url && j.token) return { url: j.url, token: j.token }; } catch { /* tekstbestand */ }
  try { const [url, token] = readFileSync(join(root, "listardis", "listardis.txt"), "utf8").trim().split(/\r?\n/).map((x) => x.trim()); if (url && token) return { url, token }; } catch { /* geen */ }
  return null;
}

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

export async function verwerk({ root, log = console.log, leesFn = lees, meldFn = meldListardis, inst = instellingen(root) }) {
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
      const r = inst ? await meldFn({ ...b, instellingen: inst }) : { ok: false, fout: "geen gegevens voor LisTARDIS op deze pc" };
      log(`meldingen: ${b.sleutel} ${r.ok ? `in LisTARDIS (${r.id ?? "ok"})` : `mislukt: ${r.fout}`}`);
      if (!r.ok) { goed = false; continue; }
      gedaan[b.sleutel] = { id: r.id ?? null, tijd: new Date().toISOString() };
      writeFileSync(stand, JSON.stringify(gedaan, null, 1));
    }
  }
  return goed;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = (await verwerk({ root: process.env.MCP_ROOT || "C:\\mcp" })) ? 0 : 1;
