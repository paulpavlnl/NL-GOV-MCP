// Claude Code-hook: weigert het samenvoegen van een PR zolang de laatste testuitslag fouten bevat.
//   PostToolUse en PostToolUseFailure: onthoudt per repo de uitslag van elk testcommando.
//   PreToolUse: weigert een merge als (a) hetzelfde commando ook test, (b) de laatste uitslag fouten
//   had of (c) een controle op de laatste commit van de PR bij GitHub is mislukt.
// Geen testuitslag bekend = geen bezwaar. Gaat de hook zelf stuk, dan houdt hij niets tegen (wel log).
// Registreren: zie README, "Samenvoegen alleen met geslaagde tests".
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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

// Een merge-aanroep: PUT samen met .../pulls/N/merge, een los stuk "/merge" of het veld merge_method.
const isMergeAanroep = (t) => /\bPUT\b/i.test(t) && /pulls\b.{0,60}?\/merge\b|["'`}]\/merge\b|\bmerge_method\b/.test(t);
const repos = (t) => [...new Set([...String(t).matchAll(/(?:repos\/|(?<!api\.)github\.com\/)([\w.-]+\/[\w-][\w.-]*?)(?=\.git\b|[^\w.-]|$)/g)].map((m) => m[1]))];

// Losse scripts (node pr.mjs merge 8, node "$S/x.mjs" repo 1): de aanroep staat dan in het bestand.
function scriptMerge(deel, map, cmd, lees) {
  const m = deel.match(new RegExp(VOOR + PROG(String.raw`node|bun|python[\d.]*|py|bash|sh|pwsh|powershell`) + String.raw`\s+(?:-\S+\s+)*("[^"]+"|'[^']+'|\S+\.(?:[cm]?js|ts|py|sh|ps1))(?:\s+(.*))?$`, "i"));
  if (!m) return null;
  const bron = m[1].replace(/^["']|["']$/g, "").replace(/\$(?:env:)?\{?(\w+)\}?/g, (heel, v) => cmd.match(new RegExp(String.raw`(?:^|[\s;&$])${v}\s*=\s*["']?([^"';&\n]+)`))?.[1].trim() ?? process.env[v] ?? heel);
  const arg = m[2] ?? "", woorden = arg.split(/\s+/).map((w) => w.replace(/^["']|["']$/g, "")).filter(Boolean);
  let t;
  try { t = lees(resolve(map, pad(bron))); } catch { if (!/\bmerge\b|samenvoeg/i.test(arg)) return null; t = ""; }
  if (t && !isMergeAanroep(t)) return null;
  // Kent het script een keuzewoord, dan telt alleen een start met zo'n woord.
  const keuze = [...t.matchAll(/["'](merge|samenvoegen|doe|ja)["']/g)].map((x) => x[1]).filter((w, _, a) => w !== "merge" || a.length > 1 || /(?:[=!]==?\s*|case\s+|\bin\s+\(?)["']merge["']/.test(t));
  if (keuze.length && !keuze.some((w) => woorden.includes(w)) && !/merge|samenvoeg/i.test(bron.split(/[\\/]/).pop())) return null;
  let r = [...new Set([...repos(arg), ...woorden.filter((w) => /^[\w-][\w.-]*\/[\w-][\w.-]*$/.test(w))])];
  const eigenaar = t.match(/repos\/([\w-]+)\/["'`$]/)?.[1];
  if (!r.length && eigenaar) r = woorden.filter((w) => /^[a-z][\w.-]*$/i.test(w) && !/^(?:merge|samenvoegen|doe|ja|nee|x|squash|rebase)$/i.test(w)).slice(0, 1).map((w) => `${eigenaar}/${w}`);
  const vast = [...new Set([...t.matchAll(/pulls\/(\d+)\b/g)].map((x) => x[1]))];
  return { repos: r.length ? r : repos(t), nr: woorden.find((w) => /^#?\d+$/.test(w))?.replace("#", "") ?? (vast.length === 1 ? vast[0] : ""), ...(r.length ? {} : { tekst: t }) };
}

// { repos, nr } van de PR die het commando samenvoegt, of null. Lege repos: niet uit de tekst te halen.
export function mergeVan(tool, invoer, cwd = ".", lees = (b) => readFileSync(b, "utf8")) {
  if (/merge_pull_request$/i.test(tool)) {
    return { repos: [`${invoer.owner}/${invoer.repo}`], nr: String(invoer.pullNumber ?? invoer.pull_number ?? "") };
  }
  const cmd = String(invoer?.command ?? "");
  for (const d of delen(cmd)) {
    if (new RegExp(VOOR + PROG("gh") + String.raw`\s+pr\s+merge(?:\s|$)`, "i").test(d)) {
      if (/--disable-auto/.test(d)) continue;
      const url = d.match(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/);
      const vlag = d.match(/(?:\s-R|--repo)[\s=]+["']?(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+)/);
      return { repos: [url?.[1] ?? vlag?.[1]].filter(Boolean), nr: url?.[2] ?? d.match(/\bmerge\b.*?\s["']?#?(\d+)["']?(?:\s|$)/)?.[1] ?? "" };
    }
    const s = scriptMerge(d, werkmap(cmd, cwd), cmd, lees);
    if (s) return s;
  }
  // curl, gh api, Invoke-RestMethod of een script in de opdracht zelf; een commitbericht of zoekopdracht telt niet.
  const rest = delen(cmd).filter((d) => !/^(?:git|grep|rg|echo|select-string|findstr)\s/i.test(d)).join("\n");
  if (isMergeAanroep(rest) || /\bmergePullRequest\b/.test(rest)) {
    return { repos: repos(cmd), nr: rest.match(/pulls\/(\d+)\b/)?.[1] ?? "" };
  }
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

const draai = (prog, a, opt = {}) => execFileSync(prog, a, { encoding: "utf8", timeout: 8_000, windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" }, ...opt }).trim();
function repoVan(dir) {
  try { return draai("git", ["-C", dir, "remote", "get-url", "origin"]).match(/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/)?.[1] ?? ""; } catch { return ""; }
}
const bestand = (repo) => join(MAP, `${repo.toLowerCase().replace("/", "__")}.json`);
function log(regel) {
  try { mkdirSync(MAP, { recursive: true }); appendFileSync(join(MAP, "hook.log"), `${new Date().toISOString()} ${regel}\n`); } catch { /* log is bijzaak */ }
}

// De uitslag met fouten die bij deze merge hoort: van de genoemde repo's, anders van de map waarin gewerkt
// wordt, en altijd van een repo waarvan de naam in de opdracht staat (repo in een variabele).
export function foutVoor(uitslagen, namen, cmd) {
  const n = namen.map((r) => r.toLowerCase());
  return uitslagen.find((u) => u.stand === "fout" && (n.includes(u.repo.toLowerCase())
    || new RegExp(`(?<![\\w.-])${u.repo.split("/")[1].replace(/[.]/g, "\\.")}(?![\\w-])`, "i").test(cmd))) ?? null;
}
function alleUitslagen() {
  try {
    return readdirSync(MAP).filter((f) => f.endsWith(".json")).flatMap((f) => { try { return [JSON.parse(readFileSync(join(MAP, f), "utf8"))]; } catch { return []; } });
  } catch { return []; }
}

export function besluit({ zelfde, laatste, mislukteChecks, repo, nr }) {
  const pr = `${repo || "deze repo"}${nr ? ` PR ${nr}` : ""}`;
  if (zelfde) return "Test en samenvoegen staan in één commando. Draai eerst de tests, lees de uitslag en voeg daarna in een apart commando samen.";
  if (laatste?.stand === "fout") return `Samenvoegen van ${pr} geweigerd: de laatste testuitslag (${laatste.op}) had ${laatste.fouten ?? "een onbekend aantal"} fouten. Herstel de fouten, draai de tests opnieuw op de tak van de PR en voeg daarna samen.`;
  if (mislukteChecks?.length) return `Samenvoegen van ${pr} geweigerd: mislukte controle bij GitHub: ${mislukteChecks.join(", ")}. Herstel dit eerst.`;
  return null;
}

// Mislukte jobs op de laatste commit. Ook per stap kijken: met continue-on-error blijft een job met een
// mislukte test groen.
export function misluktIn(checkRuns, jobs) {
  const fout = (c) => ["failure", "timed_out", "startup_failure"].includes(c);
  return [...new Set([...checkRuns.filter((c) => fout(c.conclusion)), ...jobs.filter((j) => fout(j.conclusion) || (j.steps ?? []).some((s) => fout(s.conclusion)))].map((x) => x.name))];
}
async function checks(repo, nr) {
  if (!repo || !nr) return [];
  try {
    const sleutel = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
      || draai("git", ["credential", "fill"], { input: "protocol=https\nhost=github.com\n\n" }).match(/^password=(.*)$/m)?.[1];
    const signal = AbortSignal.timeout(20_000);
    const api = async (p) => {
      const r = await fetch(`https://api.github.com/repos/${repo}/${p}`, { signal, headers: { accept: "application/vnd.github+json", "user-agent": "merge-hook", ...(sleutel && { authorization: `Bearer ${sleutel}` }) } });
      if (!r.ok) throw new Error(`GitHub gaf ${r.status}`);
      return r.json();
    };
    const sha = (await api(`pulls/${nr}`)).head.sha;
    const [c, r] = await Promise.all([api(`commits/${sha}/check-runs?per_page=100`), api(`actions/runs?head_sha=${sha}&per_page=20`)]);
    // Per workflow alleen de nieuwste run.
    const nieuwste = [...new Map([...r.workflow_runs].sort((a, b) => a.run_number - b.run_number).map((x) => [x.workflow_id, x])).values()];
    const jobs = (await Promise.all(nieuwste.map((x) => api(`actions/runs/${x.id}/jobs?per_page=100`)))).flatMap((x) => x.jobs);
    return misluktIn(c.check_runs, jobs);
  } catch (e) { log(`controles van ${repo} PR ${nr} niet gelezen: ${String(e.message).split("\n")[0]}`); return []; }
}

export async function verwerk(h) {
  const cmd = String(h.tool_input?.command ?? ""), cwd = h.cwd || process.cwd();
  if (h.hook_event_name === "PreToolUse") {
    const m = mergeVan(h.tool_name, h.tool_input ?? {}, cwd);
    if (!m) return null;
    const namen = m.repos.length ? m.repos : [repoVan(werkmap(cmd, cwd))].filter(Boolean);
    const laatste = foutVoor(alleUitslagen(), namen, `${cmd}\n${m.tekst ?? ""}`);
    const repo = laatste?.repo ?? namen[0] ?? "", nr = m.nr;
    const weiger = besluit({ zelfde: delen(cmd).some(isTest), laatste, repo, nr })
      ?? besluit({ mislukteChecks: namen.length === 1 ? await checks(namen[0], nr) : [], repo, nr });
    log(`${weiger ? "GEWEIGERD" : "toegelaten"} ${repo || "?"} PR ${nr || "?"}`);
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
    const uit = await verwerk(JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, "")));
    if (uit) process.stdout.write(JSON.stringify(uit));
  } catch (e) { log(`hook mislukt: ${e.message}`); }
}
