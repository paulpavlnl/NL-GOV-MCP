import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { bestanden, vinger, vulSjabloon } from "./herstel.mjs";

const map = mkdtempSync(join(tmpdir(), "herstel-"));
mkdirSync(join(map, "node_modules"));
mkdirSync(join(map, "sub"));
for (const [f, t] of [[".env", "a"], ["sub/b.txt", "b"], ["node_modules/c.js", "c"]]) writeFileSync(join(map, f), t);

test("bestanden: punt-bestanden mee, node_modules niet", () => {
  assert.deepEqual(bestanden(map).sort(), [".env", join("sub", "b.txt")].sort());
});
test("vinger verandert alleen met de inhoud", () => {
  const a = vinger(map).hash;
  writeFileSync(join(map, ".env"), "a");
  assert.equal(vinger(map).hash, a);
  writeFileSync(join(map, ".env"), "x");
  assert.notEqual(vinger(map).hash, a);
});
test("sjabloon: elk veld bekend, onbekend veld geeft een fout", () => {
  assert.throws(() => vulSjabloon("{{NIETS}}", {}));
  const velden = [...readFileSync(new URL("./HERSTEL.sjabloon.md", import.meta.url), "utf8").matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
  const code = readFileSync(new URL("./herstel.mjs", import.meta.url), "utf8");
  for (const v of velden) assert.match(code, new RegExp(`\\b${v}[:,]`), v);
});

test("cloudgegevens: naslagregels en triggers uit de opgeslagen antwoorden", async () => {
  const { naslagRegels, triggers } = await import("./cloud.mjs");
  assert.deepEqual(naslagRegels('{"notice":"x"}\n<untrusted>\n{"id":"plekken","version":2,"updatedAt":"t","data":{"tekst":"a"}}\n</untrusted>').map((d) => d.id), ["plekken"]);
  assert.equal(triggers('HTTP 200\n{"data":[{"id":"trig_1","name":"a } b"}]}\nnog een regel {los}').data[0].id, "trig_1");
});
