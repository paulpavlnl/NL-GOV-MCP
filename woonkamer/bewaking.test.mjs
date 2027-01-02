import { test } from "node:test";
import assert from "node:assert/strict";
import { alarmStap, beoordeelSpraak, beoordeelBridge, beoordeelDrive, driveStap, MELD_PAUL, meldClaude, proefVernieuwen } from "./bewaking.mjs";

const MIN = 60_000;

test("bridge: verbonden is goed", () => {
  assert.deepEqual(beoordeelBridge(200, { connected: true, state: "connected", paired: true }), { goed: true });
});

test("bridge: geweigerde versie, verbroken koppeling en geen antwoord", () => {
  const oud = beoordeelBridge(503, { connected: false, state: "outdated", paired: true, lastError: { code: "405" } });
  assert.equal(oud.goed, false);
  assert.match(oud.oorzaak, /clientversie, code 405/);
  assert.match(oud.advies, /whatsmeow/);
  assert.match(beoordeelBridge(503, { connected: false, state: "logged_out", paired: false }).advies, /QR/);
  assert.match(beoordeelBridge(503, { connected: false, state: "error", paired: true }).oorzaak, /niet verbonden/);
  assert.match(beoordeelBridge("ECONNREFUSED", null).oorzaak, /antwoordt niet/);
  assert.equal(beoordeelBridge(503, null).goed, false);
});

test("alarm: na 15 minuten, daarna elke 6 uur, opgelost alleen na een alarm", () => {
  const s = {}, t = 1_000_000_000_000;
  assert.equal(alarmStap(s, true, t), null);
  assert.equal(alarmStap(s, true, t + 14 * MIN), null);
  assert.equal(alarmStap(s, true, t + 15 * MIN), "alarm");
  s.alarm_om = t + 15 * MIN;
  assert.equal(alarmStap(s, true, t + 17 * MIN), null);
  assert.equal(alarmStap(s, true, t + 15 * MIN + 360 * MIN), "alarm");
  assert.equal(alarmStap(s, false, t + 400 * MIN), "opgelost");
  assert.equal(alarmStap({ storing_sinds: t }, false, t + 5 * MIN), null);
  assert.equal(alarmStap({}, false, t), null);
});

test("Google Drive: rij die beweegt is goed, stilstaande rij, losgekoppeld en gestopt niet", () => {
  const uur = 3_600_000, stand = {}, m = { draait: true, gekoppeld: true, wachtrij: 26000, eerste: 5 };
  assert.equal(beoordeelDrive(m, stand, 1000).goed, true);
  assert.equal(beoordeelDrive({ ...m, eerste: 9 }, stand, 1000 + 3 * uur).goed, true);
  assert.equal(beoordeelDrive({ ...m, eerste: 9 }, stand, 1000 + 4 * uur).goed, true);
  assert.match(beoordeelDrive({ ...m, eerste: 9 }, stand, 1000 + 5.1 * uur).oorzaak, /staat stil/);
  assert.equal(beoordeelDrive({ ...m, eerste: 9, wachtrij: 2 }, stand, 1000 + 6 * uur).goed, true);
  assert.equal(beoordeelDrive({ ...m, gekoppeld: false }, {}).goed, false);
  assert.equal(beoordeelDrive({ draait: false }, {}).goed, false);
});

test("Google Drive: eerst herstarten, dan pas één melding, na herstel opnieuw", () => {
  const s = {}, t = 1_000_000_000_000, stuk = { goed: false, herstart: true }, los = { goed: false };
  assert.equal(driveStap(s, stuk, t), null);
  assert.equal(driveStap(s, stuk, t + 6 * MIN), "herstart");
  assert.equal(driveStap(s, stuk, t + 20 * MIN), null);
  assert.equal(driveStap(s, stuk, t + 36 * MIN), "melden");
  s.gemeld = t + 36 * MIN;
  assert.equal(driveStap(s, stuk, t + 900 * MIN), null);
  assert.equal(driveStap(s, { goed: true }, t + 901 * MIN), null);
  assert.deepEqual(s, {});
  assert.equal(driveStap(s, los, t), null);
  assert.equal(driveStap(s, los, t + 15 * MIN), "melden");
});

test("Google Drive: proefbestand moet binnen 3 uur aankomen", () => {
  const uur = 3_600_000, t = 1_000_000_000_000, m = { draait: true, gekoppeld: true, wachtrij: 1, eerste: 7 };
  const met = (aangekomen, geschreven) => beoordeelDrive({ ...m, proef: { aangekomen, geschreven } }, {}, t);
  assert.equal(met(true, t - 9 * uur).goed, true);
  assert.equal(met(false, t - 2 * uur).goed, true);
  assert.equal(met(false, t - 3 * uur).goed, false);
  assert.equal(met(false, t - 3 * uur).herstart, true);
  assert.equal(proefVernieuwen(null, t), true);
  assert.equal(proefVernieuwen({ aangekomen: true, geschreven: t - 2 * uur }, t), true);
  assert.equal(proefVernieuwen({ aangekomen: true, geschreven: t - 0.5 * uur }, t), false);
  assert.equal(proefVernieuwen({ aangekomen: false, geschreven: t - 9 * uur }, t), false);
});

test("spraak: geen stand, verse stand, storingen en verouderde stand", () => {
  const t = 1_000_000_000_000;
  assert.deepEqual(beoordeelSpraak(null, t), { lopend: 0, storingen: [], acties: [] });
  assert.deepEqual(beoordeelSpraak({ tijd: t / 1000 - 30, lopend: 1, storingen: [] }, t), { lopend: 1, storingen: [], acties: [] });
  const s = beoordeelSpraak({ tijd: t / 1000 - 30, lopend: 1, storingen: ["NN: Word hangt 40 min op a.mp3", "ophalen uit Dropbox staat 16 min stil", "NN: 1 bestand(en) mislukt"] }, t);
  assert.deepEqual(s.acties, ["word", "dienst"]);
  assert.equal(s.storingen.length, 3);
  assert.deepEqual(beoordeelSpraak({ tijd: t / 1000 - 600, lopend: 1, storingen: [] }, t).acties, ["dienst"]);
  assert.deepEqual(beoordeelSpraak({ tijd: t / 1000 - 600, lopend: 0, storingen: ["oud"] }, t).storingen, []);
});

test("melding gaat eerst naar Claude en alleen bij een fout naar LisTARDIS", async () => {
  const naar = [];
  const meldFn = async (m) => { naar.push(m.titel); return { ok: true }; };
  const goed = await meldClaude({ titel: "t", notitie: "n" }, { vuurFn: async (x) => { naar.push(x); }, meldFn, inst: () => null });
  assert.deepEqual([goed.route, naar], ["Claude-taak", [`t. n ${MELD_PAUL}`]]);
  const vuurFn = async () => { throw new Error("fire 401"); };
  assert.equal((await meldClaude({ titel: "t", notitie: "n" }, { vuurFn, meldFn, inst: () => null })).route, "LisTARDIS");
  const dicht = await meldClaude({ titel: "t", notitie: "n" }, { vuurFn, meldFn: async () => ({ ok: false, fout: "x" }), inst: () => null });
  assert.equal(dicht.ok, false);
});
