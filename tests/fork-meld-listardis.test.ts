// FORK: meldingen gaan eerst naar de LisTARDIS-Inbox, met Workflowy als terugval (20-12-2026).
import { describe, expect, it } from "vitest";
// @ts-ignore -- .mjs-script zonder types
import { leesRpc, meldListardis } from "../scripts/meld-listardis.mjs";
// @ts-ignore -- .mjs-script zonder types
import { meldWorkflowy } from "../scripts/meld-workflowy.mjs";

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

  it("meldWorkflowy valt terug op Workflowy als LisTARDIS faalt", async () => {
    const urls: string[] = [];
    const fetchFn = async (u: string) => {
      urls.push(u);
      if (u.includes("listardis")) return antwoord("kapot", 502);
      return antwoord('{"id":"wf1"}');
    };
    const r = await meldWorkflowy({ titel: "x", sleutel: "k", listardis: inst, fetchFn });
    expect(r).toMatchObject({ ok: true, id: "wf1", waar: "Workflowy" });
    expect(r.waarschuwing).toMatch(/502/);
  });

  it("meldWorkflowy gebruikt LisTARDIS als die werkt", async () => {
    const fetchFn = async (u: string, o: any) => {
      if (!u.includes("listardis")) throw new Error("Workflowy mag niet");
      const b = JSON.parse(o.body);
      if (b.method === "tools/call") return antwoord('{"jsonrpc":"2.0","id":2,"result":{"structuredContent":{"id":"n2"}}}');
      return antwoord('{"jsonrpc":"2.0","id":1,"result":{}}');
    };
    const r = await meldWorkflowy({ titel: "x", sleutel: "k", listardis: inst, fetchFn });
    expect(r).toEqual({ ok: true, id: "n2", waar: "LisTARDIS" });
  });
});
