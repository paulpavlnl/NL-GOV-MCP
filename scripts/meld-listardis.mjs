#!/usr/bin/env node
/**
 * FORK: een melding in de LisTARDIS-Inbox via de MCP-endpoint van LisTARDIS (Streamable HTTP, JSON-RPC).
 * Enige meldroute sinds 21-12-2026 (geen terugval op Workflowy). Hoogstens 3 pogingen met dezelfde
 * clientRequestId, dus nooit een dubbele taak. Geen afhankelijkheden.
 *
 * Instellingen: LISTARDIS_MCP_URL, LISTARDIS_TOKEN (omgeving, of bronsleutels.env in de privé-repo
 * naast deze map). Het token wordt nooit gelogd.
 *
 *   node scripts/meld-listardis.mjs "titel" "notitie"
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const hier = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** { url, token } uit de omgeving of uit bronsleutels.env naast deze repo; ontbrekende velden undefined. */
export function listardisInstellingen(env = process.env) {
  const uit = { url: env.LISTARDIS_MCP_URL?.trim() || undefined, token: env.LISTARDIS_TOKEN?.trim() || undefined };
  if (uit.url && uit.token) return uit;
  for (const d of ["verwijzingscontrole", "verwijzingscontrole-en-uitbreiding"]) {
    const f = join(hier, "..", d, "bronsleutels.env");
    if (!existsSync(f)) continue;
    const tekst = readFileSync(f, "utf8");
    uit.url ??= /^\s*LISTARDIS_MCP_URL\s*=\s*(\S+)/m.exec(tekst)?.[1];
    uit.token ??= /^\s*LISTARDIS_TOKEN\s*=\s*(\S+)/m.exec(tekst)?.[1];
  }
  return uit;
}

/** Leest een JSON-RPC-antwoord, ook als de server het als SSE (data:-regels) stuurt. */
export function leesRpc(tekst) {
  const t = String(tekst).trim();
  if (!t) return null;
  if (t.startsWith("{") || t.startsWith("[")) return JSON.parse(t);
  const data = t.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).filter(Boolean);
  for (let i = data.length - 1; i >= 0; i--) {
    try { const j = JSON.parse(data[i]); if (j && (j.result !== undefined || j.error !== undefined)) return j; } catch { /* volgende */ }
  }
  return null;
}

/** Zet een melding (afvinkbaar) in de LisTARDIS-Inbox; bij een tijdelijke fout (netwerk, 429, 5xx) opnieuw. Geeft { ok, id?, fout? }; gooit nooit. */
export async function meldListardis({ pogingen = 3, wachtMs = 5_000, ...opdracht }) {
  let r;
  for (let i = 1; i <= pogingen; i++) {
    r = await meldEenKeer(opdracht);
    if (r.ok || !r.tijdelijk) break;
    if (i < pogingen) await new Promise((klaar) => setTimeout(klaar, i * wachtMs));
  }
  const { tijdelijk, ...uit } = r;
  return uit;
}

async function meldEenKeer({ titel, notitie = "", instellingen = listardisInstellingen(), fetchFn = fetch, timeoutMs = 40_000 }) {
  const { url, token } = instellingen ?? {};
  if (!url || !token) return { ok: false, fout: "geen LISTARDIS_MCP_URL/LISTARDIS_TOKEN" };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  let sessie;
  const post = async (body) => {
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    if (sessie) headers["mcp-session-id"] = sessie;
    const r = await fetchFn(url, { method: "POST", signal: ctrl.signal, headers, body: JSON.stringify(body) });
    sessie = r.headers?.get?.("mcp-session-id") || sessie;
    const tekst = await r.text();
    if (!r.ok) throw Object.assign(new Error(`LisTARDIS HTTP ${r.status}: ${tekst.slice(0, 200)}`), { blijvend: r.status < 500 && r.status !== 429 });
    return tekst;
  };
  try {
    leesRpc(await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "meld-listardis", version: "1.0.0" } } }));
    await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    const naam = `- [ ] ${String(titel).replace(/\s+/g, " ").slice(0, 400)}`;
    const sleutel = createHash("sha256").update(`${titel}\n${notitie}`).digest("hex").slice(0, 24);
    const args = { target: "inbox", markdown: naam, clientRequestId: `meld-${sleutel}` };
    const extra = String(notitie).trim();
    if (extra) { args.title = naam; args.text = extra.slice(0, 8000); delete args.markdown; }
    const j = leesRpc(await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "create_node", arguments: args } }));
    if (!j) return { ok: false, fout: "LisTARDIS: leeg antwoord" };
    if (j.error) return { ok: false, fout: `LisTARDIS: ${j.error.message ?? JSON.stringify(j.error).slice(0, 200)}` };
    if (j.result?.isError) return { ok: false, fout: `LisTARDIS: ${JSON.stringify(j.result.content ?? j.result).slice(0, 200)}` };
    let id;
    try { const c = j.result?.structuredContent ?? JSON.parse(j.result?.content?.[0]?.text ?? "{}"); id = c?.node?.id ?? c?.id ?? c?.nodeId; } catch { /* geen json */ }
    return { ok: true, id };
  } catch (e) { return { ok: false, tijdelijk: !e?.blijvend, fout: e instanceof Error ? e.message : String(e) }; }
  finally { clearTimeout(t); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [titel, notitie] = process.argv.slice(2);
  const r = await meldListardis({ titel: titel ?? "Melding", notitie: notitie ?? "" });
  console.log(r.ok ? `Gemeld in LisTARDIS (${r.id ?? "ok"}).` : `Melding mislukt: ${r.fout}`);
  process.exitCode = r.ok ? 0 : 1;
}
