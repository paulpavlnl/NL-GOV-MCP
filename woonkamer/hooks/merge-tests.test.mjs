import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beoordeel, delen, foutVoor, isTest, misluktIn, mergeVan, uitslag, werkmap } from "./merge-tests.mjs";

const HOOK = fileURLToPath(new URL("./merge-tests.mjs", import.meta.url));
const merge = (c) => mergeVan("Bash", { command: c });

test("testcommando's herkennen", () => {
  for (const c of ["npm test", "npm run test:unit -- --run", "npm --prefix C:\\x test", "node --test", "node --test woonkamer/a.test.mjs", '"C:\\Program Files\\nodejs\\node.exe" --test', "npx vitest run", "python -m pytest -q", "python -m unittest", "$uit = npm test", "CI=1 npm test"]) assert.ok(isTest(c), c);
  for (const c of ["npm install", "npm run build", "node server.mjs", "git commit -m \"npm test\"", "echo npm test", "cat pytest.ini", "cat x/npm test"]) assert.ok(!isTest(c), c);
  assert.ok(!delen('git commit -m "a && npm test"').some(isTest));
});

test("merges herkennen", () => {
  const is = (c, repos, nr) => assert.deepEqual(merge(c), { repos, nr }, c);
  is("gh pr merge 11 --merge -R o/r", ["o/r"], "11");
  is("gh pr merge https://github.com/o/r/pull/7 --squash", ["o/r"], "7");
  is("gh api -X PUT repos/o/r/pulls/12/merge", ["o/r"], "12");
  is("Invoke-RestMethod -Method Put -Uri https://api.github.com/repos/o/r/pulls/3/merge", ["o/r"], "3");
  is('A=https://api.github.com/repos/o/r; curl -s -X PUT -H "$H" "$A/pulls/41/merge"', ["o/r"], "41");
  is('node -e "fetch(`https://api.github.com/repos/${r}/pulls/${nr}/merge`, { method: \'PUT\' })"', [], "");
  assert.deepEqual(mergeVan("mcp__github__merge_pull_request", { owner: "o", repo: "r", pullNumber: 4 }), { repos: ["o/r"], nr: "4" });
  for (const c of ["gh api repos/o/r/pulls/12/merge", "gh pr view 11", 'git commit -m "gh pr merge 3"', 'git commit -m "PUT pulls/3/merge"', "git merge upstream/main"]) assert.equal(merge(c), null, c);
});

test("merges via een los script", () => {
  const script = (t) => (c) => { const m = mergeVan("Bash", { command: c }, "/w", () => t); return m && { repos: m.repos, nr: m.nr }; };
  const a = script('const [c,repo,...a]=process.argv.slice(2); const R="/repos/o/"+repo; if(c==="merge") await api("PUT", R+"/pulls/"+a[0]+"/merge", { merge_method: "merge" })');
  assert.deepEqual(a("node pr.mjs merge x-mcp 8"), { repos: ["o/x-mcp"], nr: "8" });
  assert.deepEqual(a("cd /w && node pr.mjs merge o/r 1"), { repos: ["o/r"], nr: "1" });
  assert.equal(a("node pr.mjs maak x-mcp titel"), null);
  const zonderWoord = script('const [repo, nr, sha] = process.argv.slice(2); await api(`/repos/o/${repo}/pulls/${nr}/merge`, "PUT", { merge_method: "merge", sha })');
  assert.deepEqual(zonderWoord("node klaar.mjs x-mcp 12 abc123"), { repos: ["o/x-mcp"], nr: "12" });
  const delenPad = script("const P='/repos/o/portaal/pulls/3'; if (process.argv[2] === 'doe') api(P+'/merge', 'PUT')");
  assert.deepEqual(delenPad("node x.mjs doe"), { repos: ["o/portaal"], nr: "3" });
  assert.equal(delenPad("node x.mjs"), null);
  assert.equal(script("console.log(1)")("node pr.mjs merge 8"), null);
  let pad; mergeVan("Bash", { command: 'S=/tmp/s; node "$S/pr.mjs" merge 8' }, "/w", (p) => { pad = p; return ""; });
  assert.match(pad, /tmp.s.pr\.mjs$/);
  assert.ok(mergeVan("Bash", { command: "cat > /w/p.mjs <<'X'\nawait api('PUT', p+'/merge', { merge_method: 'merge' })\nX\nnode /w/p.mjs" }, "/w", () => { throw new Error("bestaat nog niet"); }));
});

test("repo in een variabele: de naam in de opdracht telt", () => {
  const u = [{ repo: "o/alimentatie-mcp", stand: "fout" }, { repo: "o/mcp", stand: "goed" }];
  assert.ok(foutVoor(u, [], "R=alimentatie-mcp; curl -X PUT $R/pulls/1/merge"));
  assert.equal(foutVoor(u, ["o/mcp"], "repos/o/mcp/pulls/1/merge"), null);
  assert.equal(foutVoor(u, ["o/alimentatie-mcp-2"], "repos/o/alimentatie-mcp-2/pulls/1/merge"), null);
});

test("mislukte stap in een groene job telt als mislukt", () => {
  assert.deepEqual(misluktIn([{ name: "a", conclusion: "success" }], [{ name: "tests", conclusion: "success", steps: [{ conclusion: "failure" }] }, { name: "b", conclusion: "success", steps: [{ conclusion: "skipped" }] }]), ["tests"]);
});

test("uitslag lezen", () => {
  assert.equal(uitslag("# tests 34\n# pass 32\n# fail 2\n").fouten, 2);
  assert.equal(uitslag("ℹ pass 34\nℹ fail 0\n").fouten, 0);
  assert.equal(uitslag("Ôä╣ fail 3\r\n").fouten, 3);
  assert.ok(uitslag("\x1b[31m Test Files  1 failed | 3 passed (4)\n      Tests  2 failed | 30 passed (32)").fouten > 0);
  assert.equal(uitslag("      Tests  30 passed (30)").fouten, 0);
  assert.equal(uitslag("=== 2 failed, 8 passed in 0.31s ===").fouten, 2);
  assert.equal(uitslag("10 passed in 0.31s").fouten, 0);
  assert.equal(uitslag("FAILED (failures=1, errors=2)").fouten, 3);
  assert.equal(uitslag("Ran 3 tests in 0.1s\n\nOK\n").fouten, 0);
  assert.equal(uitslag("geen uitslag"), null);
});

test("zonder leesbare uitslag telt alleen wat vaststaat", () => {
  assert.equal(beoordeel("npm test", "", false).stand, "goed");
  assert.equal(beoordeel("npm test", "Exit code 1", true).stand, "fout");
  assert.equal(beoordeel("npm test > uit.txt; echo klaar", "klaar", false), null);
});

test("map volgt cd", () => assert.match(werkmap("cd /map/sub && npm test", "/elders"), /map.sub$/));

test("hele keten: fout weigert, geslaagd en geen tests laten door, test en merge samen weigert", () => {
  const repo = mkdtempSync(join(tmpdir(), "repo-")), map = mkdtempSync(join(tmpdir(), "uitslag-"));
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "remote", "add", "origin", "https://github.com/o/r.git"]);
  const hook = (h) => {
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ cwd: repo, tool_name: "Bash", ...h }), encoding: "utf8", env: { ...process.env, TESTUITSLAG_MAP: map } });
    assert.equal(r.status, 0);
    return r.stdout && JSON.parse(r.stdout).hookSpecificOutput.permissionDecision;
  };
  const pre = (command) => hook({ hook_event_name: "PreToolUse", tool_input: { command } });
  const na = (stdout) => hook({ hook_event_name: "PostToolUse", tool_input: { command: "npm test | tail -5" }, tool_response: { stdout } });
  assert.equal(pre("gh pr merge --merge"), "");
  na("# pass 32\n# fail 2");
  assert.equal(pre("gh pr merge --merge"), "deny");
  assert.equal(pre("gh pr merge --merge -R O/R"), "deny");
  assert.equal(pre("gh pr merge --merge -R o/ander"), "");
  assert.equal(pre("git push"), "");
  na("# pass 34\n# fail 0");
  assert.equal(pre("gh pr merge --merge"), "");
  assert.equal(pre("npm test; git commit -am x; gh pr merge --merge"), "deny");
  hook({ hook_event_name: "PostToolUseFailure", tool_input: { command: "npm test" }, error: "Exit code 1" });
  assert.equal(pre("gh pr merge --merge"), "deny");
});
