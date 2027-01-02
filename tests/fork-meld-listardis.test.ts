// FORK: meldingen voor de LisTARDIS-Inbox gaan via de tak `meldingen`; niets schrijft zelf in LisTARDIS (Paul 02-01-2027).
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-ignore -- .mjs-script zonder types
import { meldListardis, zetInWachtrij } from "../scripts/meld-listardis.mjs";
// @ts-ignore
import { verwerk } from "../woonkamer/meldingen.mjs";

const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
function proefRepo() {
  const kaal = mkdtempSync(join(tmpdir(), "meldrepo-")), werk = mkdtempSync(join(tmpdir(), "meldwerk-"));
  git(kaal, "init", "--bare", "--quiet"); git(werk, "init", "--quiet"); writeFileSync(join(werk, "README.md"), "x");
  git(werk, "add", "."); git(werk, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "-m", "x"); git(werk, "push", "--quiet", kaal, "HEAD:refs/heads/meldingen");
  return kaal;
}
const bestanden = (kaal: string) => git(kaal, "ls-tree", "-r", "--name-only", "meldingen", "meldingen/").split("\n").filter(Boolean);

describe("meld-listardis (FORK)", () => {
  it("zet een melding op de tak meldingen, dezelfde maar één keer", async () => {
    const repo = `file://${proefRepo()}`, kaal = repo.slice(7);
    const r = await meldListardis({ titel: "⚠️ CI mislukt", notitie: "Run x", repo });
    expect(r.ok).toBe(true);
    expect(await meldListardis({ titel: "⚠️ CI mislukt", notitie: "Run x", repo })).toEqual(r);
    expect((await meldListardis({ titel: "ander", repo })).ok).toBe(true);
    expect(bestanden(kaal)).toHaveLength(2);
    expect(JSON.parse(git(kaal, "show", `meldingen:meldingen/${r.id}.json`))).toMatchObject({ titel: "⚠️ CI mislukt", notitie: "Run x" });
  });

  it("maakt de tak als die nog niet bestaat", async () => {
    const kaal = mkdtempSync(join(tmpdir(), "meldleeg-")); git(kaal, "init", "--bare", "--quiet");
    const r = await meldListardis({ titel: "eerste", repo: `file://${kaal}`, pogingen: 1 });
    expect(r.ok).toBe(true);
    expect(bestanden(kaal)).toEqual([`meldingen/${r.id}.json`]);
  });

  it("geen verbinding: niet ok, gooit niet, toont geen inloggegevens", async () => {
    const r = await meldListardis({ titel: "x", repo: "https://u:geheim@127.0.0.1:1/x.git", pogingen: 2, wachtMs: 0 });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("geheim");
  });

  it("workflow: bericht op de eigen tak; de pc brengt het één keer over", async () => {
    let gestuurd: any;
    const r = await zetInWachtrij({ titel: "t @Claude", notitie: "n", env: { GITHUB_TOKEN: "geheim", GITHUB_REPOSITORY: "a/b" } as any, fetchFn: (async (u: string, o: any) => { gestuurd = { u, b: JSON.parse(o.body) }; return { ok: true, status: 201, text: async () => "{}" }; }) as any });
    expect(r.ok).toBe(true);
    expect(gestuurd.b.branch).toBe("meldingen");
    expect(JSON.parse(Buffer.from(gestuurd.b.content, "base64").toString())).toMatchObject({ titel: "t @Claude", notitie: "n" });
    const root = mkdtempSync(join(tmpdir(), "meld-"));
    let n = 0;
    const opts: any = { root, log: () => {}, leesFn: (_: string, repo: string) => (repo === "whatsapp-mcp" ? [{ sleutel: "x", titel: "t", notitie: "" }] : []), meldFn: async () => { n++; return n === 1 ? { ok: false, fout: "504" } : { ok: true, id: "i" }; } };
    expect(await verwerk(opts)).toBe(false);
    expect(await verwerk(opts)).toBe(true);
    await verwerk(opts);
    expect(n).toBe(2);
  });
});
