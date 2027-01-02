/**
 * Doorgifte (30-12-2026): MCP-servers van anderen achter een geheim pad, voor clients die geen API-sleutel of
 * Bearer-token kunnen meesturen (Gemini Enterprise: alleen OAuth of "Geen"). De proxy zet de sleutel er zelf bij.
 *
 *   /composio/mcp/<geheim>   -> https://connect.composio.dev/mcp   met x-consumer-api-key
 *   /listardis/mcp/<geheim>  -> https://www.listardis.com/mcp      met Authorization: Bearer
 *   /tipuapp/mcp/<geheim>    -> https://connect.tipuapp.com/mcp    met OAuth, eenmalig aangemeld op /tipuapp/aanmelden/<geheim> (tipuapp.mjs)
 *
 * Het geheime pad is de enige toegangscontrole: wie het adres heeft, werkt met Pauls account.
 * De paden maakt de proxy zelf aan in data/doorgifte.json; ander pad = ander adres (bestand aanpassen, proxy herstarten).
 * Sleutels: secrets/composio.json ({ "key" }) en secrets/listardis.json of listardis/listardis.txt; per verzoek gelezen.
 * Zolang de Composio-sleutel ontbreekt, kan die eenmalig worden ingevoerd op /composio/sleutel/<geheim>; daarna is die pagina dicht.
 * Schrijven in LisTARDIS gaat niet rechtstreeks door (Paul 02-01-2027): de aanroep komt versleuteld op de tak `meldingen` van workflowy-mcp,
 * de taak "Portaal bijwerken" zet hem in de database van het Portaal en die werkt LisTARDIS af en toe bij. Lezen gaat
 * meteen door; een opdracht met @Claude start het voorfilter zelf (startOpdracht).
 * Nooit loggen: pad, koppen of inhoud.
 */
import https from "node:https";
import { createCipheriv, publicEncrypt, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { maakTipuapp } from "./tipuapp.mjs";
import { zetOpTak } from "../scripts/meld-listardis.mjs";

const ROOT = process.env.MCP_ROOT || "C:\\mcp";
const PADEN = join(ROOT, "data", "doorgifte.json");
const COMPOSIO = join(ROOT, "secrets", "composio.json");
const TIJD_MS = 10 * 60 * 1000;

const json = (f) => { try { return JSON.parse(readFileSync(f, "utf8").replace(/^\uFEFF/, "")); } catch { return {}; } };

function listardisToken() {
  const j = json(join(ROOT, "secrets", "listardis.json"));
  if (j.token) return j.token;
  try { return readFileSync(join(ROOT, "listardis", "listardis.txt"), "utf8").trim().split(/\r?\n/)[1]?.trim(); } catch { return undefined; }
}

export const doelen = {
  composio: { url: "https://connect.composio.dev/mcp", kop: () => { const k = json(COMPOSIO).key; return k && { "x-consumer-api-key": k }; } },
  listardis: { url: "https://www.listardis.com/mcp", kop: () => { const t = listardisToken(); return t && { authorization: `Bearer ${t}` }; } },
  tipuapp: maakTipuapp(),
};

/** De geheime paden; ontbrekende worden aangemaakt. Een bestaand maar onleesbaar bestand wordt nooit overschreven. */
export function paden(bestand = PADEN) {
  let p = {};
  if (existsSync(bestand)) p = JSON.parse(readFileSync(bestand, "utf8"));
  const mist = ["composio", "listardis", "sleutelpagina", "tipuapp", "tipuapp_aanmelden"].filter((k) => !/^[\w-]{32,}$/.test(p[k] || ""));
  if (mist.length) {
    for (const k of mist) p[k] = randomBytes(32).toString("hex");
    mkdirSync(dirname(bestand), { recursive: true });
    writeFileSync(bestand, JSON.stringify(p, null, 2));
  }
  return p;
}

const gelijk = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** { naam, soort: "mcp" | "sleutel" | "aanmelden" | "terug" | "onbekend" } voor paden onder /composio, /listardis en /tipuapp; anders undefined. */
export function kies(url, p) {
  if (/^\/callback\?/.test(url)) return { naam: "tipuapp", soort: "terug" };
  const m = url.match(/^\/(composio|listardis|tipuapp)(?:[/?]|$)/);
  if (!m) return undefined;
  const d = url.split("?")[0].match(/^\/(composio|listardis|tipuapp)\/(mcp|sleutel|aanmelden)\/([\w-]+)\/?$/);
  if (d?.[2] === "mcp" && gelijk(d[3], p[d[1]])) return { naam: d[1], soort: "mcp" };
  if (d?.[1] === "composio" && d[2] === "sleutel" && gelijk(d[3], p.sleutelpagina)) return { naam: "composio", soort: "sleutel" };
  if (d?.[1] === "tipuapp" && d[2] === "aanmelden" && gelijk(d[3], p.tipuapp_aanmelden)) return { naam: "tipuapp", soort: "aanmelden" };
  return { naam: m[1], soort: "onbekend" };
}

// Alleen wat MCP nodig heeft gaat mee: geen cookies, adressen of aanmelding van de client.
const HEEN = ["content-type", "content-length", "accept", "user-agent", "last-event-id"];
export function koppenHeen(h, geheim) {
  const uit = {};
  for (const [k, v] of Object.entries(h)) if (HEEN.includes(k) || k.startsWith("mcp-")) uit[k] = v;
  return { ...uit, ...geheim };
}
const WEG = new Set(["www-authenticate", "set-cookie", "connection", "keep-alive", "location", "strict-transport-security", "alt-svc"]);
export const koppenTerug = (h) => Object.fromEntries(Object.entries(h).filter(([k]) => !WEG.has(k)));

function fout(res, status, tekst) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: tekst }));
}

const SCHRIJFT = new Set(["create_node", "edit_node", "move_node", "schedule_node", "set_calendar_category", "set_completion", "append_to_node", "edit_remark", "update_tags", "delete_node", "configure_arc", "log_arc_activity"]);
/** Deze maken punten buiten de rij om; een gewoon create_node doet hetzelfde. Mini Apps en inrichting (write_mini_app, configure_checklist) gaan door. */
const NIET = new Set(["create_node_with_transmogrifier", "create_reference"]);
let volgnr = 0;

/** Nummers die hier zijn uitgegeven en nog niet in LisTARDIS bestaan; bewaard, zodat ze na een herstart nog kloppen. */
const EIGEN = (root) => join(root, "data", "doorgifte-rij.json");
export const eigen = new Set(Array.isArray(json(EIGEN(ROOT))) ? json(EIGEN(ROOT)) : []);
function onthoud(k, root) {
  eigen.add(k);
  while (eigen.size > 2000) eigen.delete(eigen.values().next().value);
  try { mkdirSync(join(root, "data"), { recursive: true }); writeFileSync(EIGEN(root), JSON.stringify([...eigen])); } catch { /* dan alleen tot de herstart */ }
}
const NUMMER = /(?<!nieuw:)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const metNieuw = (x) => JSON.parse(JSON.stringify(x).replace(NUMMER, (i) => (eigen.has(i) ? `nieuw:${i}` : i)));

/** De regel voor de database bij een schrijfaanroep van LisTARDIS; undefined als de aanroep gewoon door mag. */
export function rijRegel(bericht, k) {
  const { name: tool, arguments: a = {} } = bericht?.params ?? {};
  if (bericht?.method !== "tools/call" || !SCHRIJFT.has(tool)) return undefined;
  const { expectedRevision, clientRequestId, idempotencyKey, descendants, ...rest } = a, args = metNieuw(rest);
  const vast = { bron: "koppeling pc", sinds: new Date().toISOString(), n: volgnr++, poging: 0 };
  return tool === "delete_node" ? { s: "weg", id: args.nodeId, ...vast } : { s: "tool", tool, a: args, ...vast, k };
}

/**
 * Een opdracht aan Claude wacht niet op LisTARDIS: het voorfilter (workflowy-mcp, voorfilter/portaal.mjs) start hem uit deze map en
 * herkent de regel als die later in LisTARDIS staat. Lukt het wegschrijven niet, dan start hij zodra de regel daar staat.
 */
export function startOpdracht(r, root = ROOT) {
  if (r?.tool !== "create_node") return false;
  const t = [r.a.title, r.a.text ?? r.a.markdown].filter(Boolean).join("\n").trim(), i = t.search(/(?<![\w"“„'])@claude(?![\w-])/i);
  if (i < 0) return false;
  const map = join(root, "data", "voorwerk", "opdrachten"), f = join(map, `${r.k}.json`);
  const pad = t.slice(0, i).replace(/^\s*- \[ \]\s*/, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[\s·:]+$/, "").slice(0, 300);
  try {
    mkdirSync(map, { recursive: true });
    writeFileSync(f + ".tmp", JSON.stringify({ id: r.k, tekst: t.slice(i, i + 8000), pad, zaak: r.a.parentId ?? null, opdracht: null, op: r.sinds, keer: 0 })); renameSync(f + ".tmp", f);
    return true;
  } catch { return false; }
}

/** Inhoud alleen leesbaar voor de taak in Claude: de regels kunnen gegevens van cliënten bevatten. */
export function verzegel(tekst, pem = readFileSync(new URL("./meld-openbaar.pem", import.meta.url), "utf8")) {
  const sleutel = randomBytes(32), iv = randomBytes(12), c = createCipheriv("aes-256-gcm", sleutel, iv);
  const data = Buffer.concat([c.update(tekst, "utf8"), c.final()]);
  return JSON.stringify({ v: 1, sleutel: publicEncrypt({ key: pem, oaepHash: "sha256" }, sleutel).toString("base64"), iv: iv.toString("base64"), merk: c.getAuthTag().toString("base64"), data: data.toString("base64") });
}

/** Schrijfaanroep klaarzetten; true als het verzoek hier is beantwoord. */
export async function naarRij(tekst, res, zet = zetOpTak, root = ROOT) {
  let b;
  try { b = JSON.parse(tekst); } catch { return false; }
  const k = randomUUID(), r = rijRegel(b, k), niet = NIET.has(b?.params?.name);
  if (!r && !niet && !(Array.isArray(b) && b.some((x) => rijRegel(x, k)))) return false;
  const klaar = r ? await zet(`rij-${k}`, verzegel(JSON.stringify({ rij: r, tijd: r.sinds }))) : { ok: false, fout: niet ? "gebruik create_node" : "één aanroep per verzoek" };
  if (klaar.ok && r.tool === "create_node") { onthoud(k, root); startOpdracht(r, root); }
  const id = b?.params?.arguments?.nodeId ?? k;
  const uit = { ok: true, node: { id, sourceId: id }, uitleg: "Staat in de database van het Portaal en komt binnen enkele uren in LisTARDIS. Dit nummer is te gebruiken als parentId of nodeId in een volgende wijziging." };
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ jsonrpc: "2.0", id: b.id ?? null, result: klaar.ok ? { content: [{ type: "text", text: JSON.stringify(uit) }], structuredContent: uit } : { isError: true, content: [{ type: "text", text: `Niet bewaard: ${klaar.fout}` }] } }));
  return true;
}

export async function stuurDoor(req, res, naam, doel = doelen[naam], vraag = https.request, zet = zetOpTak, root = ROOT) {
  if (!["POST", "GET", "DELETE"].includes(req.method)) return fout(res, 405, "methode niet toegestaan");
  let geheim;
  try { geheim = await doel.kop(); } catch (e) { return fout(res, 502, `${naam} antwoordt niet (${e.code || e.name})`); }
  if (!geheim) return fout(res, 503, `sleutel voor ${naam} ontbreekt`);
  let inhoud;
  if (naam === "listardis" && req.method === "POST") {
    const delen = []; let n = 0;
    for await (const d of req) { delen.push(d); if ((n += d.length) > 30e6) return fout(res, 413, "te groot"); }
    inhoud = Buffer.concat(delen);
    if (await naarRij(inhoud.toString("utf8"), res, zet, root)) return;
  }
  const uit = vraag(doel.url, { method: req.method, headers: koppenHeen(req.headers, geheim) }, (a) => {
    // Een geweigerde sleutel is hier een fout van de proxy; 401 zou de client om OAuth laten vragen.
    if (a.statusCode === 401) doel.verlopen?.();
    if (a.statusCode === 401 || (a.statusCode >= 300 && a.statusCode < 400)) { a.resume(); return fout(res, 502, `${naam} gaf ${a.statusCode}`); }
    res.writeHead(a.statusCode || 502, koppenTerug(a.headers));
    res.flushHeaders();
    a.on("error", () => res.destroy());
    a.pipe(res);
  });
  uit.setTimeout(TIJD_MS, () => uit.destroy(new Error("time-out")));
  uit.on("error", (e) => fout(res, 502, `${naam} antwoordt niet (${e.code || e.message})`));
  res.on("close", () => uit.destroy());
  if (inhoud) uit.end(inhoud); else req.pipe(uit);
}

async function keur(key) {
  const r = await fetch(doelen.composio.url, {
    method: "POST", signal: AbortSignal.timeout(30_000),
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-consumer-api-key": key },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "woonkamer-doorgifte", version: "1" } } }),
  });
  return r.status === 200 && (await r.text()).includes('"serverInfo"');
}

/** Eenmalige invoer van de Composio-sleutel; de sleutel wordt eerst bij Composio beproefd en nooit teruggegeven. */
export async function sleutelpagina(req, res, { bestand = COMPOSIO, keuren = keur } = {}) {
  const toon = (status, inhoud) => {
    res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" });
    res.end(`<!doctype html><html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Composio-sleutel</title><body style="font:16px sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem">${inhoud}`);
  };
  if (json(bestand).key) return toon(410, "<p>De sleutel is al opgeslagen. Deze pagina is gesloten.</p>");
  const formulier = (melding = "") => `<h1>Composio-sleutel</h1>${melding}<form method="post"><p><input name="key" type="password" autocomplete="off" required style="width:100%;font:inherit;padding:.5rem"></p><p><button style="font:inherit;padding:.5rem 1rem">Opslaan</button></p></form>`;
  if (req.method === "GET") return toon(200, formulier());
  if (req.method !== "POST") return toon(405, "<p>Niet toegestaan.</p>");
  let tekst = "";
  for await (const d of req) { tekst += d; if (tekst.length > 4096) return toon(413, "<p>Te lang.</p>"); }
  const key = (new URLSearchParams(tekst).get("key") || "").trim();
  if (!/^[\x21-\x7e]{8,512}$/.test(key)) return toon(400, formulier("<p>Dit is geen geldige sleutel.</p>"));
  let goed;
  try { goed = await keuren(key); } catch { return toon(502, formulier("<p>Composio antwoordt niet. Probeer het opnieuw.</p>")); }
  if (!goed) return toon(400, formulier("<p>Composio weigert deze sleutel.</p>"));
  writeFileSync(bestand, JSON.stringify({ key }));
  return toon(200, "<p>Opgeslagen. De koppeling met Composio werkt.</p>");
}

/** Behandelt een verzoek onder /composio, /listardis of /tipuapp. Geeft false als het pad niet van de doorgifte is. */
export function doorgifte(req, res, p) {
  const k = kies(req.url || "/", p);
  if (!k) return false;
  const start = Date.now();
  res.on("close", () => console.log(JSON.stringify({ t: new Date(start).toISOString(), m: req.method, route: `/${k.naam}`, doorgifte: k.soort, sessie: Boolean(req.headers["mcp-session-id"]), status: res.statusCode, ms: Date.now() - start })));
  if (k.soort === "mcp") stuurDoor(req, res, k.naam).catch(() => fout(res, 500, "mislukt"));
  else if (k.soort === "sleutel") sleutelpagina(req, res).catch(() => fout(res, 500, "mislukt"));
  else if (k.soort === "aanmelden" || k.soort === "terug") doelen.tipuapp[k.soort](req, res).catch(() => fout(res, 500, "mislukt"));
  else fout(res, 404, "onbekende route");
  return true;
}
