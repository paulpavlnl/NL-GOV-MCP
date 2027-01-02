// Claude Code-hook: weigert het samenvoegen van een PR zolang de laatste testuitslag fouten bevat.
//   PostToolUse en PostToolUseFailure: onthoudt per repo de uitslag van elk testcommando.
//   PreToolUse: weigert een merge als (a) hetzelfde commando ook test, (b) de laatste uitslag fouten
//   had of (c) een controle op de laatste commit van de PR bij GitHub is mislukt.
// Geen testuitslag bekend = geen bezwaar. Gaat de hook zelf stuk, dan houdt hij niets tegen (wel log).
// Registreren: zie README, "Samenvoegen alleen met geslaagde tests".
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MAP = process.env.TESTUITSLAG_MAP || join(homedir(), ".claude", "testuitslag");

// Losse deelcommando's; tekst tussen aanhalingstekens blijft heel (een commitbericht is geen commando).
export function delen(cmd) {
  const uit = [];
  let nu = "", q = "";
  for (const c of String(cmd)) {
    if (q) { nu += c; if (c === q) q = ""; continue; }
    if (c === '"' || c === "'") { q = c; nu += c; continue; }
    if (/[;&|\n\r(){}]/.test(c)) { uit.push(nu); nu = ""; continue; }
    nu += c;
  }
  uit.push(nu);
  return uit.map((d) => d.trim()).filter(Boolean);
}

const VOOR = String.raw`^(?:\$\w+\s*=\s*|\w+=\S*\s+|(?:npx|time|timeout\s+\S+|uv\s+run|cmd\s+\/c)\s+)*`;
const PROG = (n) => String.raw`(?:"(?:[^"]*[\\/])?(?:${n})(?:\.exe|\.cmd)?"|'(?:[^']*[\\/])?(?:${n})(?:\.exe|\.cmd)?'|(?:[^"'\s]*[\\/])?(?:${n})(?:\.exe|\.cmd)?)`;
const TEST = [
  new RegExp(VOOR + PROG("npm|pnpm|yarn") + String.raw`\s+(?:--?\S+(?:\s+[^-\s]\S*)?\s+)*?(?:run\s+)?(?:t|test[\w:-]*)(?:\s|$)`, "i"),
  new RegExp(VOOR + PROG("node") + String.raw`\s+(?:.*\s)?--test(?:\s|$)`, "i"),
  new RegExp(VOOR + PROG("vitest|jest|pytest") + String.raw`(?:\s|$)`, "i"),
  new RegExp(VOOR + PROG(String.raw`python[\d.]*|py`) + String.raw`\s+(?:-\S+\s+)*?-m\s+(?:pytest|unittest)(?:\s|$)`, "i"),
];
export const isTest = (deel) => TEST.some((r) => r.test(deel));

export function mergeVan(tool, invoer) {
  if (/merge_pull_request$/i.test(tool)) {
    return { repo: `${invoer.owner}/${invoer.repo}`, nr: String(invoer.pullNumber ?? invoer.pull_number ?? "") };
  }
  const cmd = String(invoer?.command ?? "");
  for (const d of delen(cmd)) {
    if (new RegExp(VOOR + PROG("gh") + String.raw`\s+pr\s+merge(?:\s|$)`, "i").test(d)) {
      if (/--disable-auto/.test(d)) continue;
      const url = d.match(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/);
      const vlag = d.match(/(?:\s-R|--repo)[\s=]+["']?(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+)/);
      return { repo: url?.[1] ?? vlag?.[1] ?? "", nr: url?.[2] ?? d.match(/\bmerge\b.*?\s["']?#?(\d+)["']?(?:\s|$)/)?.[1] ?? "" };
    }
  }
  const api = cmd.match(/(?:repos\/([\w.-]+\/[\w.-]+)\/)?pulls\/(\$?[\w{}]+)\/merge\b/);
  if (api && /\bPUT\b/i.test(cmd)) return { repo: api[1] ?? "", nr: /^\d+$/.test(api[2]) ? api[2] : "" };
  if (/\bmergePullRequest\b/.test(cmd)) return { repo: "", nr: "" };
  return null;
}

// { fouten } of null als de uitvoer geen uitslag bevat.
export function uitslag(tekst) {
  // eslint-disable-next-line no-control-regex
  const t = String(tekst).replace(/\x1b\[[0-9;]*m/g, "");
  let fouten = 0, gezien = false;
  const tel = (re, n = 1) => { for (const m of t.matchAll(re)) { gezien = true; fouten += n ? Number(m[n]) : 0; } };
  tel(/^[^\w\s]\S{0,7} fail (\d+)\s*$/gm);   // node --test: '# fail 2', 'ℹ fail 2' of een verminkt teken
  tel(/^\s*Tests:?\s+(?:.*?)(\d+) failed/gm);
  tel(/^\s*Test (?:Files|Suites):?\s+(?:.*?)(\d+) failed/gm);
  tel(/^(?:=+ )?(?:.*, )?(\d+) (?:failed|errors?)\b.* in [\d.]+s/gm);
  for (const m of t.matchAll(/^FAILED \(([^)]*)\)/gm)) {
    gezien = true;
    for (const k of m[1].matchAll(/(?:failures|errors)=(\d+)/g)) fouten += Number(k[1]);
  }
  tel(/^\s*Tests:?\s+.*\d+ passed/gm, 0);
  tel(/^(?:=+ )?.*\d+ passed\b.* in [\d.]+s/gm, 0);
  tel(/^OK(?: \(.*\))?\s*$/gm, 0);
  return gezien ? { fouten } : null;
}

// Wat een testcommando opleverde: { stand: "fout" | "goed", fouten } of null (niet vast te stellen).
export function beoordeel(cmd, tekst, mislukt) {
  const u = uitslag(tekst);
  if (u?.fouten) return { stand: "fout", fouten: u.fouten };
  if (u) return { stand: "goed", fouten: 0 };
  const alleen = delen(cmd).filter((d) => !/^(?:cd|set-location|pushd)\s/i.test(d)).every(isTest);
  if (mislukt) return { stand: "fout", fouten: null };
  return alleen && !/\|\|?|;|>/.test(cmd) ? { stand: "goed", fouten: 0 } : null;
}

export function werkmap(cmd, cwd) {
  let m = cwd;
  for (const d of delen(cmd)) {
    if (isTest(d)) {
      const p = d.match(/--prefix[\s=]+(?:"([^"]+)"|'([^']+)'|(\S+))/);
      return p ? resolve(m, pad(p[1] ?? p[2] ?? p[3])) : m;
    }
    const c = d.match(/^(?:cd|set-location|pushd|sl)\s+(?:\/d\s+|-(?:literal)?path\s+)?(?:"([^"]+)"|'([^']+)'|(\S+))/i);
    if (c) m = resolve(m, pad(c[1] ?? c[2] ?? c[3]));
  }
  return m;
}
// Git Bash schrijft C:\x als /c/x.
const pad = (p) => process.platform === "win32" ? p.replace(/^\/([a-z])\//i, "$1:/") : p;

const draai = (prog, a, opt = {}) => execFileSync(prog, a, { encoding: "utf8", timeout: 12_000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"], ...opt }).trim();
function repoVan(dir) {
  try { return draai("git", ["-C", dir, "remote", "get-url", "origin"]).match(/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/)?.[1] ?? ""; } catch { return ""; }
}
const bestand = (repo) => join(MAP, `${repo.toLowerCase().replace("/", "__")}.json`);
function log(regel) {
  try { mkdirSync(MAP, { recursive: true }); appendFileSync(join(MAP, "hook.log"), `${new Date().toISOString()} ${regel}\n`); } catch { /* log is bijzaak */ }
}

export function besluit({ zelfde, laatste, mislukteChecks, repo, nr }) {
  const pr = `${repo || "deze repo"}${nr ? ` PR ${nr}` : ""}`;
  if (zelfde) return "Test en samenvoegen staan in één commando. Draai eerst de tests, lees de uitslag en voeg daarna in een apart commando samen.";
  if (laatste?.stand === "fout") return `Samenvoegen van ${pr} geweigerd: de laatste testuitslag (${laatste.op}) had ${laatste.fouten ?? "een onbekend aantal"} fouten. Herstel de fouten, draai de tests opnieuw op de tak van de PR en voeg daarna samen.`;
  if (mislukteChecks?.length) return `Samenvoegen van ${pr} geweigerd: mislukte controle bij GitHub: ${mislukteChecks.join(", ")}. Herstel dit eerst.`;
  return null;
}

function checks(repo, nr) {
  if (!repo || !nr) return [];
  try {
    const sha = draai("gh", ["api", `repos/${repo}/pulls/${nr}`, "--jq", ".head.sha"]);
    return draai("gh", ["api", `repos/${repo}/commits/${sha}/check-runs?per_page=100`, "--jq",
      '.check_runs[]|select(.conclusion=="failure" or .conclusion=="timed_out" or .conclusion=="startup_failure")|.name']).split(/\r?\n/).filter(Boolean);
  } catch (e) { log(`controles van ${repo} PR ${nr} niet gelezen: ${String(e.message).split("\n")[0]}`); return []; }
}

export function verwerk(h) {
  const cmd = String(h.tool_input?.command ?? ""), cwd = h.cwd || process.cwd();
  if (h.hook_event_name === "PreToolUse") {
    const m = mergeVan(h.tool_name, h.tool_input ?? {});
    if (!m) return null;
    const repo = m.repo && !/[{$]/.test(m.repo) ? m.repo : repoVan(werkmap(cmd, cwd));
    let laatste = null;
    try { laatste = JSON.parse(readFileSync(bestand(repo), "utf8")); } catch { /* nog geen uitslag */ }
    const zelfde = delen(cmd).some(isTest);
    const weiger = besluit({ zelfde, laatste, repo, nr: m.nr })
      ?? besluit({ mislukteChecks: checks(repo, m.nr), repo, nr: m.nr });
    log(`${weiger ? "GEWEIGERD" : "toegelaten"} ${repo} PR ${m.nr || "?"}`);
    return weiger && { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: weiger } };
  }
  const test = delen(cmd).filter(isTest);
  if (!test.length) return null;
  const r = h.tool_response;
  const tekst = typeof r === "string" ? r : [r?.stdout, r?.stderr, h.error].filter(Boolean).join("\n");
  const u = beoordeel(cmd, tekst, h.hook_event_name === "PostToolUseFailure" && !h.is_interrupt);
  const repo = repoVan(werkmap(cmd, cwd));
  if (!u || !repo || r?.backgroundTaskId) { log(`uitslag niet vast te stellen (${repo || "geen repo"})`); return null; }
  mkdirSync(MAP, { recursive: true });
  const op = new Date().toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam", dateStyle: "short", timeStyle: "short" });
  writeFileSync(bestand(repo), JSON.stringify({ repo, ...u, op, commando: test.join(" ; ").slice(0, 200) }, null, 1));
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const uit = verwerk(JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, "")));
    if (uit) process.stdout.write(JSON.stringify(uit));
  } catch (e) { log(`hook mislukt: ${e.message}`); }
}
