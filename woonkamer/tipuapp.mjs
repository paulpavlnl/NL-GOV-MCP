/**
 * TipuApp (30-12-2026) kent alleen OAuth, zonder vaste sleutel. De proxy meldt zich daarom zelf aan als client:
 * Paul opent één keer /tipuapp/aanmelden/<geheim> en geeft bij TipuApp toestemming; daarna houdt de proxy de
 * toegang bij in secrets/tipuapp.json (elk verversingstoken vervangt het vorige). Nooit loggen of teruggeven.
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASIS = "https://connect.tipuapp.com";
const SCOPE = "tipuapp.drafts offline_access";
const GELDIG_MS = 15 * 60 * 1000;

export function maakTipuapp({ bestand = join(process.env.MCP_ROOT || "C:\\mcp", "secrets", "tipuapp.json"), basis = BASIS } = {}) {
  const lees = () => { try { return JSON.parse(readFileSync(bestand, "utf8")); } catch { return {}; } };
  const schrijf = (d) => { writeFileSync(`${bestand}.nieuw`, JSON.stringify(d)); renameSync(`${bestand}.nieuw`, bestand); };
  const bezig = new Map(); // state -> { verifier, client, terug, tot }
  let verversing;

  async function vraag(pad, opties) {
    const r = await fetch(basis + pad, { method: "POST", signal: AbortSignal.timeout(30_000), redirect: "error", ...opties });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`TipuApp gaf ${r.status}`), { code: `${r.status} ${String(j.error || "").slice(0, 40)}`.trim(), geweigerd: j.error === "invalid_grant" });
    return j;
  }
  function bewaar(t, client, vorige) {
    if (!t.access_token) throw new Error("TipuApp gaf geen toegang");
    schrijf({ client, toegang: t.access_token, verversing: t.refresh_token || vorige, tot: Date.now() + (Number(t.expires_in) || 3600) * 1000 });
  }

  async function ververs() {
    const d = lees();
    if (!d.verversing) return undefined;
    try {
      bewaar(await vraag("/oauth/token", { body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: d.verversing, client_id: d.client, resource: `${basis}/mcp` }) }), d.client, d.verversing);
    } catch (e) {
      console.log(`tipuapp: verversen mislukt (${e.code || e.name})`);
      if (!e.geweigerd) throw e;
      schrijf({}); // ingetrokken: de aanmeldpagina gaat weer open
    }
    return lees().toegang;
  }

  /** De kop met een geldig token, of undefined als Paul nog (of opnieuw) moet aanmelden. Nooit twee verversingen tegelijk. */
  async function kop() {
    const d = lees();
    let t = d.toegang;
    if (!t || d.tot - Date.now() < 60_000) t = await (verversing ??= ververs().finally(() => { verversing = undefined; }));
    return t && { authorization: `Bearer ${t}` };
  }
  /** TipuApp weigerde het token: bij het volgende verzoek verversen. */
  function verlopen() { const d = lees(); if (d.toegang) schrijf({ ...d, tot: 0 }); }

  const toon = (res, status, tekst) => {
    res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" });
    res.end(`<!doctype html><html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>TipuApp</title><body style="font:16px sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem"><p>${tekst}</p>`);
  };

  /** Stuurt Paul door naar de toestemming van TipuApp. Dicht zolang er een werkende aanmelding is. */
  async function aanmelden(req, res) {
    if (req.method !== "GET") return toon(res, 405, "Niet toegestaan.");
    if (lees().verversing) return toon(res, 410, "TipuApp is al gekoppeld. Deze pagina is gesloten.");
    const terug = `https://${req.headers.host}/tipuapp/terug`;
    let client;
    try {
      client = (await vraag("/oauth/register", { headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Gemini via woonkamer", redirect_uris: [terug], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope: SCOPE }) })).client_id;
      if (!client) throw new Error("geen client_id");
    } catch (e) { return toon(res, 502, `TipuApp accepteert de aanmelding nu niet (${String(e.code || e.name).replace(/[^\w .-]/g, "")}).`); }
    for (const [k, v] of bezig) if (v.tot < Date.now()) bezig.delete(k);
    const state = randomBytes(32).toString("hex"), verifier = randomBytes(48).toString("base64url");
    bezig.set(state, { verifier, client, terug, tot: Date.now() + GELDIG_MS });
    const q = new URLSearchParams({ response_type: "code", client_id: client, redirect_uri: terug, scope: SCOPE, state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", resource: `${basis}/mcp` });
    res.writeHead(302, { Location: `${basis}/oauth/authorize?${q}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    res.end();
  }

  /** TipuApp stuurt de browser hierheen terug; alleen een zelf uitgegeven state telt, en maar één keer. */
  async function terug(req, res) {
    const q = new URL(req.url, "http://x").searchParams, b = bezig.get(q.get("state") || "");
    if (req.method !== "GET" || !b || b.tot < Date.now() || (q.get("iss") && q.get("iss") !== basis)) return toon(res, 400, "Deze aanmelding is verlopen of onbekend. Open de aanmeldlink opnieuw.");
    bezig.delete(q.get("state"));
    if (!q.get("code")) return toon(res, 400, "TipuApp gaf geen toestemming. Open de aanmeldlink opnieuw.");
    try {
      bewaar(await vraag("/oauth/token", { body: new URLSearchParams({ grant_type: "authorization_code", code: q.get("code"), redirect_uri: b.terug, client_id: b.client, code_verifier: b.verifier, resource: `${basis}/mcp` }) }), b.client);
    } catch (e) { console.log(`tipuapp: aanmelden mislukt (${e.code || e.name})`); return toon(res, 502, "Aanmelden bij TipuApp is mislukt. Open de aanmeldlink opnieuw."); }
    return toon(res, 200, "TipuApp is gekoppeld. Je kunt dit venster sluiten.");
  }
  return { url: `${basis}/mcp`, kop, verlopen, aanmelden, terug };
}
