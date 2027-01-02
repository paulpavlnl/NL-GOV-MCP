import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beoordeel, delen, isTest, mergeVan, uitslag, werkmap } from "./merge-tests.mjs";

const HOOK = fileURLToPath(new URL("./merge-tests.mjs", import.meta.url));
const merge = (c) => mergeVan("Bash", { command: c });

test("testcommando's herkennen", () => {
  for (const c of ["npm test", "npm run test:unit -- --run", "npm --prefix C:\\x test", "node --test", "node --test woonkamer/a.test.mjs", '"C:\\Program Files\\nodejs\\node.exe" --test', "npx vitest run", "python -m pytest -q", "python -m unittest", "$uit = npm test", "CI=1 npm test"]) assert.ok(isTest(c), c);
  for (const c of ["npm install", "npm run build", "node server.mjs", "git commit -m \"npm test\"", "echo npm test", "cat pytest.ini", "cat x/npm test"]) assert.ok(!isTest(c), c);
  assert.ok(!delen('git commit -m "a && npm test"').some(isTest));
});

test("merges herkennen", () => {
  assert.deepEqual(merge("gh pr merge 11 --merge -R o/r"), { repo: "o/r", nr: "11" });
  assert.deepEqual(merge("gh pr merge https://github.com/o/r/pull/7 --squash"), { repo: "o/r", nr: "7" });
  assert.deepEqual(merge("gh api -X PUT repos/o/r/pulls/12/merge"), { repo: "o/r", nr: "12" });
  assert.deepEqual(merge("Invoke-RestMethod -Method Put -Uri https://api.github.com/repos/o/r/pulls/3/merge"), { repo: "o/r", nr: "3" });
  assert.deepEqual(mergeVan("mcp__github__merge_pull_request", { owner: "o", repo: "r", pullNumber: 4 }), { repo: "o/r", nr: "4" });
  for (const c of ["gh api repos/o/r/pulls/12/merge", "gh pr view 11", 'git commit -m "gh pr merge 3"', "git merge upstream/main"]) assert.equal(merge(c), null, c);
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

test("map volgt cd", () => assert.equal(werkmap("cd /a/b && npm test", "/x"), "/a/b"));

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
