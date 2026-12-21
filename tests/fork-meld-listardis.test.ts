// FORK: meldingen gaan naar de LisTARDIS-Inbox; geen terugval op Workflowy (21-12-2026).
import { describe, expect, it } from "vitest";
// @ts-ignore -- .mjs-script zonder types
import { leesRpc, meldListardis, zetInWachtrij } from "../scripts/meld-listardis.mjs";
// @ts-ignore
import { verwerk } from "../woonkamer/meldingen.mjs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const antwoord = (body: string, status = 200, sessie?: string) => ({
  ok: status < 400, status, text: async () => body, headers: { get: (h: string) => (h === "mcp-session-id" ? sessie ?? null : null) },
});
const inst = { url: "https://listardis.test/mcp", token: "geheim" };

describe("meld-listardis (FORK)", () => {
  it("leest JSON en SSE", () => {
    expect(leesRpc('{"jsonrpc":"2.0","id":1,"result":{}}').result).toEqual({});
    expect(leesRpc('event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"ok":1}}\n\n').result).toEqual({ ok: 1 });
  });

  it("maakt een vinkvak in de Inbox via create_node, met sessie-id", async () => {
    const calls: any[] = [];
    const fetchFn = async (_u: string, o: any) => {
      const b = JSON.parse(o.body); calls.push({ b, h: o.headers });
      if (b.method === "initialize") return antwoord('{"jsonrpc":"2.0","id":1,"result":{}}', 200, "s1");
      if (b.method === "tools/call") return antwoord(`data: ${JSON.stringify({ jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: '{"node":{"id":"n1"}}' }] } })}\n\n`);
      return antwoord("", 202);
    };
    const r = await meldListardis({ titel: "⚠️ CI mislukt", notitie: "Run x", instellingen: inst, fetchFn });
    expect(r).toEqual({ ok: true, id: "n1" });
    const call = calls.find((c) => c.b.method === "tools/call");
    expect(call.h["mcp-session-id"]).toBe("s1");
    expect(call.h.Authorization).toBe("Bearer geheim");
    expect(call.b.params.name).toBe("create_node");
    expect(call.b.params.arguments).toMatchObject({ target: "inbox", title: "- [ ] ⚠️ CI mislukt", text: "Run x" });
    expect(call.b.params.arguments.clientRequestId).toMatch(/^meld-/);
  });

  it("zonder instellingen: niet ok, geen aanroep", async () => {
    const r = await meldListardis({ titel: "x", instellingen: {}, fetchFn: async () => { throw new Error("mag niet"); } });
    expect(r.ok).toBe(false);
  });

  it("probeert een tijdelijke fout opnieuw met dezelfde clientRequestId; geen terugval op Workflowy", async () => {
    const urls: string[] = [], ids: string[] = [];
    let n = 0;
    const fetchFn = async (u: string, o: any) => {
      urls.push(u);
      const b = JSON.parse(o.body);
      if (b.method !== "tools/call") return antwoord('{"jsonrpc":"2.0","id":1,"result":{}}');
      ids.push(b.params.arguments.clientRequestId);
      return ++n === 1 ? antwoord("kapot", 504) : antwoord('{"jsonrpc":"2.0","id":2,"result":{"structuredContent":{"id":"n2"}}}');
    };
    const r = await meldListardis({ titel: "x", instellingen: inst, fetchFn, wachtMs: 0 });
    expect(r).toEqual({ ok: true, id: "n2" });
    expect(new Set(ids).size).toBe(1);
    expect(new Set(urls)).toEqual(new Set([inst.url]));
  });

  it("geweigerd token: één poging, fout zonder token", async () => {
    let n = 0;
    const r = await meldListardis({ titel: "x", instellingen: inst, wachtMs: 0, fetchFn: async () => { n++; return antwoord("nee", 401); } });
    expect(n).toBe(1);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("geheim");
  });

  it("zonder LisTARDIS-gegevens: bericht op de tak meldingen, de pc zet het één keer in LisTARDIS", async () => {
    let gestuurd: any;
    const r = await zetInWachtrij({ titel: "t @Claude", notitie: "n", env: { GITHUB_TOKEN: "geheim", GITHUB_REPOSITORY: "a/b" } as any, fetchFn: (async (u: string, o: any) => { gestuurd = { u, b: JSON.parse(o.body) }; return antwoord("{}", 201); }) as any });
    expect(r.ok).toBe(true);
    expect(gestuurd.b.branch).toBe("meldingen");
    expect(JSON.parse(Buffer.from(gestuurd.b.content, "base64").toString())).toMatchObject({ titel: "t @Claude", notitie: "n" });
    const root = mkdtempSync(join(tmpdir(), "meld-"));
    let n = 0;
    const opts: any = { root, log: () => {}, inst, leesFn: (_: string, repo: string) => (repo === "NL-GOV-MCP" ? [{ sleutel: "x", titel: "t", notitie: "" }] : []), meldFn: async () => { n++; return n === 1 ? { ok: false, fout: "504" } : { ok: true, id: "i" }; } };
    expect(await verwerk(opts)).toBe(false);
    expect(await verwerk(opts)).toBe(true);
    await verwerk(opts);
    expect(n).toBe(2);
  });
});
