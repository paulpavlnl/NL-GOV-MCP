import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controleer, dienstToegestaan } from './beheer.mjs';

test('diensten', () => {
  assert.ok(dienstToegestaan('mcp-workflowy'));
  assert.ok(dienstToegestaan('WhatsAppBridge1'));
  assert.ok(!dienstToegestaan('WinDefend'));
  assert.ok(!dienstToegestaan("mcp-x'; Stop-Computer"));
});

test('opdrachten', () => {
  assert.ok(controleer({ actie: 'herstart', doel: 'mcp-proxy' }).ok);
  assert.ok(!controleer({ actie: 'herstart', doel: 'mcp-proxy', argumenten: ['x'] }).ok);
  assert.ok(!controleer({ actie: 'cmd', doel: 'whoami' }).ok);
  assert.ok(controleer({ actie: 'script', doel: 'adapter-herstart.ps1', argumenten: ['Ethernet-2'] }).ok);
  assert.ok(!controleer({ actie: 'script', doel: '..\\x.ps1' }).ok);
  assert.ok(!controleer({ actie: 'script', doel: 'a.ps1', argumenten: ['a;b'] }).ok);
  assert.ok(!controleer({ actie: 'script', doel: 'a.ps1', argumenten: ['$(x)'] }).ok);
  assert.ok(!controleer(null).ok);
});
