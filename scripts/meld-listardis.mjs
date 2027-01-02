#!/usr/bin/env node
/**
 * Een melding voor de LisTARDIS-Inbox. Niets op de pc of in een workflow schrijft zelf in LisTARDIS (Paul 02-01-2027):
 * de melding wordt een bestand op de tak `meldingen` van de privérepo workflowy-mcp (NL-GOV-MCP is openbaar). De taak "Portaal bijwerken" in Claude
 * zet haar in de database van het Portaal (collectie rij), en die werkt LisTARDIS af en toe bij.
 * De sleutel volgt uit de tekst, dus dezelfde melding komt er maar één keer in. Geen afhankelijkheden.
 *
 *   node scripts/meld-listardis.mjs "titel" "notitie"
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export const MELD_REPO = "https://github.com/paulpavlnl/workflowy-mcp.git";
const sleutelVan = (titel, notitie) => createHash("sha256").update(`${titel}\n${notitie}`).digest("hex").slice(0, 24);
const inhoud = (titel, notitie) => JSON.stringify({ titel, notitie, tijd: new Date().toISOString() }, null, 1);

const draai = promisify(execFile);

/** Zet een melding klaar op de tak `meldingen`. Geeft { ok, id?, fout? }; gooit nooit. */
export const meldListardis = ({ titel, notitie = "", ...rest }) => zetOpTak(sleutelVan(titel, notitie), inhoud(titel, notitie), rest);

/** Eén bestand op de tak `meldingen`; bestaat het al, dan niets. Bij een fout of een push van een ander opnieuw. */
export async function zetOpTak(sleutel, tekst, { repo = MELD_REPO, pogingen = 3, wachtMs = 5_000 } = {}) {
  const bestand = `meldingen/${sleutel}.json`;
  let fout = "";
  for (let i = 1; i <= pogingen; i++) {
    let map;
    try {
      map = mkdtempSync(join(tmpdir(), "melding-"));
      const git = (...a) => draai("git", a, { cwd: map, timeout: 120_000, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", GCM_INTERACTIVE: "never" } })
        .catch((e) => { throw new Error(`git ${a[0]}: ${String(e.stderr || e.message).trim().slice(0, 200)}`); });
      try { await git("clone", "--quiet", "--depth", "1", "--single-branch", "--branch", "meldingen", repo, "."); }
      catch (e) { // alleen als de tak nog niet bestaat: een lege tak, los van de code
        if (!/Remote branch meldingen not found/i.test(e.message)) throw e;
        await git("init", "--quiet", "."); await git("remote", "add", "origin", repo); await git("checkout", "--quiet", "--orphan", "meldingen");
      }
      if (existsSync(join(map, bestand))) return { ok: true, id: sleutel };
      mkdirSync(join(map, "meldingen"), { recursive: true });
      writeFileSync(join(map, bestand), tekst);
      await git("add", bestand);
      await git("-c", "user.name=woonkamer", "-c", "user.email=noreply@anthropic.com", "commit", "--quiet", "-m", `Melding ${sleutel}`);
      await git("push", "--quiet", "origin", "HEAD:refs/heads/meldingen");
      return { ok: true, id: sleutel };
    } catch (e) { fout = (e instanceof Error ? e.message : String(e)).replace(/\/\/[^/@\s]+@/g, "//"); }
    finally { if (map) try { rmSync(map, { recursive: true, force: true }); } catch { /* tijdelijke map */ } }
    if (i < pogingen) await new Promise((klaar) => setTimeout(klaar, i * wachtMs));
  }
  return { ok: false, fout };
}

/**
 * In een GitHub-workflow: de melding als bestand op de tak `meldingen` van de eigen repo (met GITHUB_TOKEN). De woonkamer-pc
 * brengt ze elk uur over naar workflowy-mcp (woonkamer/meldingen.mjs). Geeft { ok, bestand?, fout? }; gooit nooit.
 */
export async function zetInWachtrij({ titel, notitie = "", env = process.env, fetchFn = fetch }) {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo } = env;
  if (!token || !repo) return { ok: false, fout: "geen GITHUB_TOKEN/GITHUB_REPOSITORY" };
  const sleutel = sleutelVan(titel, notitie);
  const bestand = `meldingen/${sleutel}.json`;
  try {
    const r = await fetchFn(`${env.GITHUB_API_URL || "https://api.github.com"}/repos/${repo}/contents/${bestand}`, {
      method: "PUT", signal: AbortSignal.timeout(40_000),
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "meld-listardis" },
      body: JSON.stringify({ message: `Melding ${sleutel}`, branch: "meldingen", content: Buffer.from(inhoud(titel, notitie)).toString("base64") }),
    });
    if (r.ok || r.status === 422) return { ok: true, bestand }; // 422: dezelfde melding stond er al
    return { ok: false, fout: `GitHub HTTP ${r.status}: ${(await r.text()).slice(0, 200)}` };
  } catch (e) { return { ok: false, fout: e instanceof Error ? e.message : String(e) }; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [titel = "Melding", notitie = ""] = process.argv.slice(2);
  const r = process.env.GITHUB_TOKEN ? await zetInWachtrij({ titel, notitie }) : await meldListardis({ titel, notitie });
  console.log(r.ok ? `Klaargezet voor de LisTARDIS-Inbox (${r.bestand ?? r.id}).` : `Melding mislukt: ${r.fout}`);
  process.exitCode = r.ok ? 0 : 1;
}
