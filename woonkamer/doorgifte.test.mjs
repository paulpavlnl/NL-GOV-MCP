// node --test woonkamer/doorgifte.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDecipheriv, generateKeyPairSync, privateDecrypt } from "node:crypto";
import { kies, paden, koppenHeen, rijRegel, startOpdracht, stuurDoor, sleutelpagina, verzegel } from "./doorgifte.mjs";

const map = mkdtempSync(join(tmpdir(), "doorgifte-"));
const luister = (f) => new Promise((k) => { const s = http.createServer(f).listen(0, "127.0.0.1", () => k({ s, basis: `http://127.0.0.1:${s.address().port}` })); });

test("paden: aangemaakt, lang en daarna gelijk", () => {
  const f = join(map, "p.json"), p = paden(f);
  assert.equal(p.composio.length, 64);
  assert.notEqual(p.composio, p.listardis);
  assert.deepEqual(paden(f), p);
});

test("alleen het juiste geheime pad komt door", () => {
  const p = { composio: "a".repeat(64), listardis: "b".repeat(64), sleutelpagina: "c".repeat(64) };
  assert.equal(kies(`/composio/mcp/${p.composio}`, p).soort, "mcp");
  assert.equal(kies(`/listardis/mcp/${p.listardis}?x=1`, p).naam, "listardis");
  assert.equal(kies(`/composio/sleutel/${p.sleutelpagina}`, p).soort, "sleutel");
  for (const u of ["/composio", "/composio/mcp", `/composio/mcp/${p.listardis}`, `/listardis/sleutel/${p.sleutelpagina}`, `/composio/mcp/${p.composio}/x`]) assert.equal(kies(u, p).soort, "onbekend", u);
  assert.equal(kies("/nlgov/mcp", p), undefined);
  assert.equal(kies("/composiox/mcp", p), undefined);
});

test("aanmelding en cookies van de client gaan niet mee", () => {
  assert.deepEqual(koppenHeen({ authorization: "x", cookie: "y", host: "h", accept: "a", "mcp-session-id": "s", "x-forwarded-for": "1" }, { authorization: "Bearer t" }), { accept: "a", "mcp-session-id": "s", authorization: "Bearer t" });
});

test("doorsturen: sleutel erbij, stroom ongebufferd, 401 wordt 502", async (t) => {
  let gezien, status = 200;
  const doel = await luister((q, r) => {
    let b = ""; q.on("data", (d) => (b += d)).on("end", () => {
      gezien = { h: q.headers, b };
      r.writeHead(status, { "content-type": "text/event-stream", "mcp-session-id": "s1", "www-authenticate": "Bearer" });
      r.write("data: 1\n\n"); setTimeout(() => r.end("data: 2\n\n"), 300);
    });
  });
  const proxy = await luister((q, r) => stuurDoor(q, r, "listardis", { url: doel.basis, kop: () => ({ authorization: "Bearer geheim" }) }, http.request));
  t.after(() => { doel.s.close(); proxy.s.close(); });
  const start = Date.now();
  const r = await fetch(proxy.basis, { method: "POST", body: "{}", headers: { authorization: "Bearer client", "content-type": "application/json" } });
  const lezer = r.body.getReader();
  await lezer.read();
  assert.ok(Date.now() - start < 250);
  while (!(await lezer.read()).done);
  assert.equal(gezien.h.authorization, "Bearer geheim");
  assert.equal(gezien.b, "{}");
  assert.equal(r.headers.get("mcp-session-id"), "s1");
  assert.equal(r.headers.get("www-authenticate"), null);
  status = 401;
  assert.equal((await fetch(proxy.basis, { method: "POST", body: "{}" })).status, 502);
});

test("sleutelpagina: weigert een foute sleutel, bewaart een goede en sluit dan", async (t) => {
  const bestand = join(map, "composio.json");
  const p = await luister((q, r) => sleutelpagina(q, r, { bestand, keuren: async (k) => k === "goedesleutel" }));
  t.after(() => p.s.close());
  const post = (key) => fetch(p.basis, { method: "POST", body: new URLSearchParams({ key }) });
  assert.equal((await fetch(p.basis)).status, 200);
  assert.equal((await post("foutesleutel")).status, 400);
  const r = await post("goedesleutel");
  assert.equal(r.status, 200);
  assert.ok(!(await r.text()).includes("goedesleutel"));
  assert.equal(JSON.parse(readFileSync(bestand, "utf8")).key, "goedesleutel");
  assert.equal((await post("goedesleutel")).status, 410);
});

test("LisTARDIS: schrijven gaat naar de rij, ook een opdracht aan Claude; lezen gaat door", async () => {
  const doen = async (params, { zet = async () => ({ ok: true }) } = {}) => {
    const { Readable, PassThrough } = await import("node:stream");
    const tekst = JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params });
    const req = Object.assign(Readable.from([Buffer.from(tekst)]), { method: "POST", headers: { "content-type": "application/json" } });
    let door, uit = ""; const gezet = [];
    const res = Object.assign(new PassThrough(), { writeHead() {}, flushHeaders() {} });
    res.on("data", (d) => { uit += d; });
    const vraag = () => Object.assign(new PassThrough(), { setTimeout() {}, end(b) { door = String(b); } });
    await stuurDoor(req, res, "listardis", { url: "https://x.test", kop: () => ({ authorization: "x" }) }, vraag, async (k, t) => { gezet.push([k, t]); return zet(); }, map);
    await new Promise((r) => setImmediate(r));
    return { door, gezet, tekst, uit: uit && JSON.parse(uit) };
  };
  const m = await doen({ name: "create_node", arguments: { target: "inbox", text: "Melk", clientRequestId: "q" } });
  assert.equal(m.door, undefined);
  assert.ok(!m.gezet[0][1].includes("Melk"));
  const p = generateKeyPairSync("rsa", { modulusLength: 2048 }), d = JSON.parse(verzegel("Melk é", p.publicKey.export({ type: "spki", format: "pem" }))), b64 = (x) => Buffer.from(x, "base64");
  const c = createDecipheriv("aes-256-gcm", privateDecrypt({ key: p.privateKey, oaepHash: "sha256" }, b64(d.sleutel)), b64(d.iv)); c.setAuthTag(b64(d.merk));
  assert.equal(Buffer.concat([c.update(b64(d.data)), c.final()]).toString(), "Melk é");
  const k = m.gezet[0][0].slice(4), regel = rijRegel({ method: "tools/call", params: { name: "create_node", arguments: { target: "inbox", text: "Melk", clientRequestId: "q" } } }, k);
  assert.deepEqual([regel.s, regel.tool, regel.a], ["tool", "create_node", { target: "inbox", text: "Melk" }]);
  assert.equal(m.uit.id, 7);
  assert.equal(m.uit.result.structuredContent.node.id, k);
  for (const p of [{ name: "get_node", arguments: { nodeId: "a" } }]) { const d = await doen(p); assert.equal(d.door, d.tekst); assert.equal(d.gezet.length, 0); }
  const onder = rijRegel({ method: "tools/call", params: { name: "create_node", arguments: { parentId: k, text: `[x](#/${k}) @Claude: bel` } } }, "z");
  assert.deepEqual([onder.a.parentId, onder.a.text], [`nieuw:${k}`, `[x](#/nieuw:${k}) @Claude: bel`]);
  assert.equal((await doen({ name: "create_node", arguments: { text: "@Claude: bel" } })).gezet.length, 1);
  assert.equal(readdirSync(join(map, "data", "voorwerk", "opdrachten")).length, 1); // in de tijdelijke map, nooit tussen de echte opdrachten
  assert.equal(startOpdracht(regel, map), false);
  assert.equal(startOpdracht({ ...onder, k: "zzzzzzzz" }, map), true);
  const o = JSON.parse(readFileSync(join(map, "data", "voorwerk", "opdrachten", "zzzzzzzz.json"), "utf8"));
  assert.deepEqual([o.id, o.tekst, o.pad, o.zaak], ["zzzzzzzz", "@Claude: bel", "x", `nieuw:${k}`]);
  assert.equal((await doen({ name: "create_reference", arguments: { nodeId: "a" } })).uit.result.isError, true);
  const f = await doen({ name: "set_completion", arguments: { nodeId: "a", completed: true } }, { zet: async () => ({ ok: false, fout: "git" }) });
  assert.equal(f.uit.result.isError, true);
});
