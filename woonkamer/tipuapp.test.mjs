// node --test woonkamer/tipuapp.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kies, stuurDoor } from "./doorgifte.mjs";
import { maakTipuapp } from "./tipuapp.mjs";

const luister = (f) => new Promise((k) => { const s = http.createServer(f).listen(0, "127.0.0.1", () => k({ s, basis: `http://127.0.0.1:${s.address().port}` })); });

test("alleen het juiste aanmeldpad", () => {
  const p = { composio: "a".repeat(64), listardis: "b".repeat(64), sleutelpagina: "c".repeat(64), tipuapp: "d".repeat(64), tipuapp_aanmelden: "e".repeat(64) };
  assert.equal(kies(`/tipuapp/mcp/${p.tipuapp}`, p).soort, "mcp");
  assert.equal(kies(`/tipuapp/aanmelden/${p.tipuapp_aanmelden}`, p).soort, "aanmelden");
  assert.equal(kies("/callback?code=1&state=2", p).soort, "terug");
  for (const u of [`/tipuapp/mcp/${p.tipuapp_aanmelden}`, `/tipuapp/aanmelden/${p.tipuapp}`, `/tipuapp/sleutel/${p.sleutelpagina}`, `/listardis/aanmelden/${p.tipuapp_aanmelden}`, "/tipuapp"]) assert.equal(kies(u, p).soort, "onbekend", u);
});

test("aanmelden, doorsturen, verversen en intrekken", async (t) => {
  let nr = 0, uitdaging, ververst = 0, ingetrokken = false, geldig;
  const tipu = await luister((q, r) => {
    let b = ""; q.on("data", (d) => (b += d)).on("end", () => {
      const j = (s, o) => { r.writeHead(s, { "content-type": "application/json" }); r.end(JSON.stringify(o)); };
      if (q.url === "/oauth/register") return j(201, { client_id: "klant" });
      if (q.url === "/mcp") return q.headers.authorization === `Bearer ${geldig}` ? j(200, { ok: b }) : j(401, {});
      const f = new URLSearchParams(b);
      if (f.get("grant_type") === "authorization_code") assert.equal(createHash("sha256").update(f.get("code_verifier")).digest("base64url"), uitdaging);
      else { ververst++; if (ingetrokken || f.get("refresh_token") !== `v${nr}`) return j(400, { error: "invalid_grant" }); }
      nr++; geldig = `t${nr}`;
      setTimeout(() => j(200, { access_token: geldig, refresh_token: `v${nr}`, expires_in: 3600 }), 50);
    });
  });
  const bestand = join(mkdtempSync(join(tmpdir(), "tipuapp-")), "tipuapp.json");
  const doel = maakTipuapp({ bestand, basis: tipu.basis });
  const proxy = await luister((q, r) => (q.url.startsWith("/a") ? doel.aanmelden(q, r) : q.url.startsWith("/callback") ? doel.terug(q, r) : stuurDoor(q, r, "tipuapp", doel, http.request)));
  t.after(() => { tipu.s.close(); proxy.s.close(); });
  const roep = () => fetch(`${proxy.basis}/mcp`, { method: "POST", body: "{}" });

  assert.equal((await roep()).status, 503);
  const start = await fetch(`${proxy.basis}/a`);
  assert.equal(start.status, 200);
  const q = new URL((await start.text()).match(/href="([^"]+)"/)[1].replaceAll("&amp;", "&")).searchParams;
  uitdaging = q.get("code_challenge");
  assert.match(q.get("redirect_uri"), /^http:\/\/localhost:\d+\/callback$/);
  assert.equal((await fetch(`${proxy.basis}/callback?code=x&state=fout`)).status, 400);
  const plak = (adres) => fetch(`${proxy.basis}/a`, { method: "POST", body: new URLSearchParams({ adres }) });
  assert.equal((await plak(`https://elders.example/callback?code=x&state=${q.get("state")}`)).status, 400);
  const klaar = await plak(`${q.get("redirect_uri")}?code=x&state=${q.get("state")}`);
  assert.equal(klaar.status, 200);
  assert.ok(!(await klaar.text()).includes("t1"));
  assert.equal((await fetch(`${proxy.basis}/callback?code=x&state=${q.get("state")}`)).status, 400);
  assert.equal((await fetch(`${proxy.basis}/a`, { redirect: "manual" })).status, 410);
  assert.deepEqual(await (await roep()).json(), { ok: "{}" });

  // Geweigerd token: deze keer 502, daarna één verversing, ook bij gelijktijdige verzoeken.
  geldig = "anders";
  assert.equal((await roep()).status, 502);
  assert.deepEqual((await Promise.all([roep(), roep(), roep()])).map((r) => r.status), [200, 200, 200]);
  assert.equal(ververst, 1);
  assert.equal(JSON.parse(readFileSync(bestand, "utf8")).verversing, "v2");

  // Ingetrokken: 503 en de aanmeldpagina gaat weer open.
  ingetrokken = true; geldig = "weg";
  assert.equal((await roep()).status, 502);
  assert.equal((await roep()).status, 503);
  assert.equal((await fetch(`${proxy.basis}/a`)).status, 200);
});
