import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ruimOp } from "./drive-iconen.mjs";

test("alleen Drive-iconen en kopieën in .git/refs gaan weg, met back-up", () => {
  const root = mkdtempSync(join(tmpdir(), "iconen-")), heads = join(root, "repos", "a", "b", ".git", "refs", "heads");
  mkdirSync(heads, { recursive: true });
  const icoon = "[.ShellClassInfo]\r\nIconResource=C:\\x\\GoogleDriveFS.exe,27";
  writeFileSync(join(heads, "main"), "abc"); writeFileSync(join(heads, "main (1)"), "abc");
  writeFileSync(join(heads, "desktop.ini"), icoon); writeFileSync(join(heads, "..", "desktop.ini"), "iets anders");
  writeFileSync(join(root, "repos", "a", "b", "desktop.ini"), icoon);
  const los = join(root, "data", "meldingen", "git", "refs"); mkdirSync(los, { recursive: true }); writeFileSync(join(los, "desktop.ini"), icoon);
  assert.equal(ruimOp(root), 3);
  assert.ok(!existsSync(join(los, "desktop.ini")));
  assert.ok(existsSync(join(heads, "main")) && existsSync(join(heads, "..", "desktop.ini")) && existsSync(join(root, "repos", "a", "b", "desktop.ini")));
  assert.ok(!existsSync(join(heads, "main (1)")) && !existsSync(join(heads, "desktop.ini")));
  assert.ok(existsSync(join(root, "data", "drive-iconen", new Date().toISOString().slice(0, 10), "repos", "a", "b", "git", "refs", "heads", "main (1)")));
  assert.equal(ruimOp(root), 0);
});
