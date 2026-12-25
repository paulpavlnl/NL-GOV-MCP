#!/usr/bin/env node
/**
 * Zet wat een Claude-sessie bij claude.ai heeft opgehaald klaar voor de herstelkopie (C:\mcp\data\herstel\cloud).
 *   node cloud.mjs naslag <bestand van db_list collectie naslag>
 *   node cloud.mjs taken <bestand per pagina van RemoteTrigger list> [...]   (alle pagina's in één aanroep)
 *   node cloud.mjs connectors <json van session_connectors_status>
 * Weigert een lijst die leeg is of veel kleiner dan de vorige.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MAP = join(process.env.HERSTEL_DATA || join(process.env.MCP_ROOT || "C:\\mcp", "data", "herstel"), "cloud");
const lees = (f) => readFileSync(f, "utf8").replace(/^\uFEFF/, "");
const cel = (x) => String(x ?? "").replace(/\s+/g, " ").replaceAll("|", "\\|").trim();

export function naslagRegels(tekst) {
  return tekst.split("\n").filter((r) => r.startsWith("{")).map((r) => JSON.parse(r)).filter((d) => d.id && d.data).map(({ id, version, updatedAt, data }) => ({ id, version, updatedAt, data }));
}
/** De JSON uit een opgeslagen antwoord van RemoteTrigger ("HTTP 200" en een regel erna horen er niet bij). */
export function triggers(tekst) {
  const begin = tekst.indexOf("{");
  for (let eind = tekst.lastIndexOf("}"); eind > begin; eind = tekst.lastIndexOf("}", eind - 1)) {
    try { return JSON.parse(tekst.slice(begin, eind + 1)); } catch { /* korter proberen */ }
  }
  throw new Error("geen JSON gevonden");
}
const prompt = (t) => t.derived_state?.prompt || t.job_config?.ccr?.events?.map((e) => e.data?.message?.content).filter((x) => typeof x === "string").join("\n") || "";
const plan = (t) => t.cron_expression?.replace("CRON_TZ=Europe/Amsterdam ", "") || (t.next_run_at ? `eenmalig ${t.next_run_at}` : "op aanroep");

function bewaar(naam, aantal, tekst) {
  mkdirSync(MAP, { recursive: true });
  const teller = join(MAP, "aantallen.json"), was = existsSync(teller) ? JSON.parse(lees(teller)) : {};
  if (!aantal || aantal < (was[naam] ?? 0) / 2) throw new Error(`${naam}: ${aantal}, vorige keer ${was[naam] ?? 0}; niet opgeslagen`);
  for (const [f, t] of Object.entries(tekst)) writeFileSync(join(MAP, f), t, "utf8");
  writeFileSync(teller, JSON.stringify({ ...was, [naam]: aantal }, null, 1));
  console.log(`${naam}: ${aantal} opgeslagen`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [wat, ...bestanden] = process.argv.slice(2);
  if (wat === "naslag") {
    const d = bestanden.flatMap((f) => naslagRegels(lees(f)));
    const aanvulling = d.find((x) => x.id === "herstel-aanvulling")?.data?.tekst ?? "";
    bewaar("naslag", d.length, { "naslag.jsonl": `${d.map((x) => JSON.stringify(x)).join("\n")}\n`, "herstel-aanvulling.md": aanvulling });
  } else if (wat === "taken") {
    const paginas = bestanden.map((f) => triggers(lees(f)));
    if (!paginas.some((p) => !p.next_cursor)) throw new Error("laatste pagina ontbreekt");
    const alle = [...new Map(paginas.flatMap((p) => p.data).map((t) => [t.id, t])).values()];
    // Herinneringen en uitgezette eenmalige taken horen niet bij de inrichting.
    const vast = alle.filter((t) => t.created_kind !== "reminder" && (t.enabled || t.cron_expression)).sort((a, b) => a.name.localeCompare(b.name));
    bewaar("taken", vast.length, {
      "cloudtaken.json": JSON.stringify(vast, null, 1),
      "cloudtaken.md": `Beheer: https://claude.ai/code/scheduled. Volledige opdrachten: \`cloudtaken.json\` in \`claude-cloud.zip\`.\n\n| Taak | Id | Wanneer | Aan | Begin van de opdracht |\n| --- | --- | --- | --- | --- |\n${vast.map((t) => `| ${cel(t.name)} | ${t.id} | ${cel(plan(t))} | ${t.enabled ? "ja" : "nee"} | ${cel(cel(prompt(t)).slice(0, 120))} |`).join("\n")}`,
    });
  } else if (wat === "connectors") {
    const j = JSON.parse(lees(bestanden[0])), lijst = Array.isArray(j) ? j : j.connectors ?? j.servers ?? [];
    const c = lijst.filter((x) => !x.kind || x.kind === "connector").map((x) => ({ naam: x.name, id: x.id ?? "" })).sort((a, b) => a.naam.localeCompare(b.naam));
    bewaar("connectors", c.length, { "connectors.json": JSON.stringify(c, null, 1), "connectors.md": `| Connector | Id |\n| --- | --- |\n${c.map((x) => `| ${cel(x.naam)} | ${cel(x.id)} |`).join("\n")}` });
  } else throw new Error("gebruik: naslag | taken | connectors");
}
