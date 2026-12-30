/**
 * TipuApp (30-12-2026) kent alleen OAuth, zonder vaste sleutel. De proxy meldt zich daarom zelf aan als client:
 * Paul opent één keer /tipuapp/aanmelden/<geheim> en geeft bij TipuApp toestemming; daarna houdt de proxy de
 * toegang bij in secrets/tipuapp.json (elk verversingstoken vervangt het vorige). Nooit loggen of teruggeven.
 * TipuApp neemt als terugkeeradres alleen bekende clients en lokale programma's aan (niet de Funnel en niet Gemini zelf),
 * dus komt de browser terug op http://localhost:<poort>/callback (alleen dat pad). Op deze pc is dat meteen klaar; op een ander apparaat plakt Paul dat adres.
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASIS = "https://connect.tipuapp.com";
const SCOPE = "tipuapp.drafts offline_access";
const TERUG = `http://localhost:${process.env.PROXY_PORT || 8080}/callback`;
const GELDIG_MS = 15 * 60 * 1000;

export function maakTipuapp({ bestand = join(process.env.MCP_ROOT || "C:\\mcp", "secrets", "tipuapp.json"), basis = BASIS } = {}) {
  const lees = () => { try { return JSON.parse(readFileSync(bestand, "utf8")); } catch { return {}; } };
  const schrijf = (d) => { writeFileSync(`${bestand}.nieuw`, JSON.stringify(d)); renameSync(`${bestand}.nieuw`, bestand); };
  const bezig = new Map(); // state -> { verifier, client, tot }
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
    res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" });
    res.end(`<!doctype html><html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>TipuApp</title><body style="font:16px sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem"><p>${tekst}</p>`);
  };

  /** Pagina met de link naar de toestemming van TipuApp en een veld voor het terugkeeradres. Dicht zolang er een werkende aanmelding is. */
  async function aanmelden(req, res) {
    if (!["GET", "POST"].includes(req.method)) return toon(res, 405, "Niet toegestaan.");
    if (lees().verversing) return toon(res, 410, "TipuApp is al gekoppeld. Deze pagina is gesloten.");
    if (req.method === "POST") {
      let tekst = "";
      for await (const d of req) { tekst += d; if (tekst.length > 8192) return toon(res, 413, "Te lang."); }
      const m = (new URLSearchParams(tekst).get("adres") || "").trim().match(/^(?:https?:\/\/)?localhost:\d+\/callback(\?\S+)$/);
      return m ? wissel(res, new URLSearchParams(m[1])) : toon(res, 400, "Dit is niet het adres waar TipuApp naartoe ging. Het begint met http://localhost. Ga terug en plak het opnieuw.");
    }
    let client;
    try {
      client = (await vraag("/oauth/register", { headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Woonkamer-proxy", redirect_uris: [TERUG], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope: SCOPE }) })).client_id;
      if (!client) throw new Error("geen client_id");
    } catch (e) { return toon(res, 502, `TipuApp accepteert de aanmelding nu niet (${String(e.code || e.name).replace(/[^\w .-]/g, "")}).`); }
    for (const [k, v] of bezig) if (v.tot < Date.now()) bezig.delete(k);
    const state = randomBytes(32).toString("hex"), verifier = randomBytes(48).toString("base64url");
    bezig.set(state, { verifier, client, tot: Date.now() + GELDIG_MS });
    const q = new URLSearchParams({ response_type: "code", client_id: client, redirect_uri: TERUG, scope: SCOPE, state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", resource: `${basis}/mcp` });
    const link = `${basis}/oauth/authorize?${q}`.replace(/&/g, "&amp;");
    return toon(res, 200, `<b>1.</b> <a href="${link}" target="_blank" rel="noreferrer">Meld je aan bij TipuApp</a> en geef toestemming.</p><p><b>2.</b> Op de woonkamer-pc zie je daarna "TipuApp is gekoppeld" en ben je klaar. Op een ander apparaat opent een pagina die niet laadt: kopieer het adres daarvan (begint met http://localhost) en plak het hier.</p><form method="post"><p><input name="adres" autocomplete="off" required style="width:100%;font:inherit;padding:.5rem"></p><p><button style="font:inherit;padding:.5rem 1rem">Koppelen</button></p></form><p>`);
  }

  /** TipuApp stuurt de browser hierheen terug; alleen een zelf uitgegeven state telt, en maar één keer. */
  async function terug(req, res) {
    if (req.method !== "GET") return toon(res, 405, "Niet toegestaan.");
    return wissel(res, new URL(req.url, "http://x").searchParams);
  }
  async function wissel(res, q) {
    const b = bezig.get(q.get("state") || "");
    if (!b || b.tot < Date.now() || (q.get("iss") && q.get("iss") !== basis)) return toon(res, 400, "Deze aanmelding is verlopen of onbekend. Open de aanmeldlink opnieuw.");
    bezig.delete(q.get("state"));
    if (!q.get("code")) return toon(res, 400, "TipuApp gaf geen toestemming. Open de aanmeldlink opnieuw.");
    try {
      bewaar(await vraag("/oauth/token", { body: new URLSearchParams({ grant_type: "authorization_code", code: q.get("code"), redirect_uri: TERUG, client_id: b.client, code_verifier: b.verifier, resource: `${basis}/mcp` }) }), b.client);
    } catch (e) { console.log(`tipuapp: aanmelden mislukt (${e.code || e.name})`); return toon(res, 502, "Aanmelden bij TipuApp is mislukt. Open de aanmeldlink opnieuw."); }
    return toon(res, 200, "TipuApp is gekoppeld. Je kunt dit venster sluiten.");
  }
  return { url: `${basis}/mcp`, kop, verlopen, aanmelden, terug };
}
