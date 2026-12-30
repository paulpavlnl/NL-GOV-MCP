import { test } from "node:test";
import assert from "node:assert/strict";
import { kiesRoute, sleutelpad } from "./proxy.mjs";

test("sleutel in het pad wordt ?key= voor servers die dat vragen", () => {
  for (const r of ["/mail", "/workflowy", "/garmin", "/spraak"]) assert.equal(sleutelpad(r, "/mcp/abc_-1"), "/mcp?key=abc_-1");
  for (const p of ["/mcp?key=x", "/mcp", "/health", "/mcp/a/b", "/mcp/a?key=b", "/bestand/x"]) assert.equal(sleutelpad("/spraak", p), p);
  assert.equal(sleutelpad("/studie", "/mcp/abc"), "/mcp/abc");
  assert.equal(kiesRoute("/mail/mcp/abc").pad, "/mcp?key=abc");
  assert.equal(kiesRoute("/mail/mcp?key=abc").pad, "/mcp?key=abc");
});
