import { test } from "node:test";
import assert from "node:assert/strict";
import { alarmStap, beoordeelBridge } from "./bewaking.mjs";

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
