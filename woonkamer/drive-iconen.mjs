/**
 * Google Drive voor desktop zet desktop.ini (map-icoon) en soms kopieën als "main (1)" in .git/refs. Git leest die als
 * verwijzing en weigert dan elke fetch ("bad object refs/desktop.ini", 30-12-2026: update-taak lag stil).
 * Hetzelfde desktop.ini in een Python-omgeving (.venv) laat jsonschema_specifications elk bestand in schemas/ als JSON lezen en
 * breekt zo elke nieuwe start van een Python-MCP (spraak, 01-01-2027; een al draaiende dienst merkt er niets van).
 * Blijvend: beheer/omgevingen-buiten-drive.ps1 zet die omgevingen buiten C:\mcp, met een junction; Drive volgt die niet. Wat hier
 * staat is het vangnet.
 * Vóór elke ronde gaan ze daarom naar data/drive-iconen/<datum>/. Alleen .git/refs en .venv; werkbestanden en Drive blijven ongemoeid.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { basename, join, relative } from "node:path";

/** Een spatie mag niet in een ref-naam: "naam (1)" is dus altijd een kopie. */
export const isRommel = (pad) => / \(\d+\)$/.test(basename(pad)) || isDriveIcoon(pad);
const isDriveIcoon = (pad) => basename(pad).toLowerCase() === "desktop.ini" && readFileSync(pad, "latin1").includes("GoogleDriveFS.exe");

function repos(map, diepte = 3) {
  if (existsSync(join(map, ".git", "refs"))) return [map];
  if (!diepte) return [];
  return readdirSync(map, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== "node_modules").flatMap((d) => repos(join(map, d.name), diepte - 1));
}

/** Python-omgevingen (herkenbaar aan pyvenv.cfg), ook in een submap van een repo. */
function omgevingen(map, diepte = 5) {
  if (existsSync(join(map, "pyvenv.cfg"))) return [map];
  if (!diepte) return [];
  let inhoud = [];
  try { inhoud = readdirSync(map, { withFileTypes: true }); } catch { return []; } // onleesbare map mag het opruimen van .git niet tegenhouden
  return inhoud.filter((d) => d.isDirectory() && d.name !== "node_modules" && d.name !== ".git").flatMap((d) => omgevingen(join(map, d.name), diepte - 1));
}

export function ruimOp(root, log = () => {}) {
  const basis = join(root, "repos");
  // Ook de losse git-map waarin meldingen.mjs de berichten uit GitHub ophaalt.
  const refs = [...(existsSync(basis) ? repos(basis) : []).map((d) => join(d, ".git", "refs")), join(root, "data", "meldingen", "git", "refs")].filter(existsSync);
  // In een .venv alleen de Drive-iconen: een naam met "(1)" kan daar van een pakket zelf zijn.
  const python = [...(existsSync(basis) ? omgevingen(basis) : []), join(root, "data", "uv-python")].filter(inDrive);
  return verplaats(root, [...refs.map((map) => [map, isRommel]), ...python.map((map) => [map, isDriveIcoon])], log);
}

/** Bestaat en is geen junction: alleen dan kan Drive erbij. */
const inDrive = (map) => existsSync(map) && !lstatSync(map).isSymbolicLink();

/** Vlak voor de start van een server: alleen zijn eigen Python-omgeving, en alleen als Drive daarbij kan. */
export function ruimVoorStart(root, venv, log = () => {}) {
  const mappen = [venv, join(root, "data", "uv-python")].filter(inDrive);
  return existsSync(venv) ? verplaats(root, mappen.map((map) => [map, isDriveIcoon]), log) : 0;
}

function verplaats(root, mappen, log) {
  let n = 0;
  for (const [map, weg] of mappen) {
    for (const d of readdirSync(map, { withFileTypes: true, recursive: true })) {
      const pad = join(d.parentPath ?? d.path, d.name);
      try {
        if (!d.isFile() || !weg(pad)) continue;
        const doel = join(root, "data", "drive-iconen", new Date().toISOString().slice(0, 10), relative(root, pad).replace(".git", "git"));
        mkdirSync(join(doel, ".."), { recursive: true });
        copyFileSync(pad, doel);
        unlinkSync(pad);
        n++;
      } catch (e) { log(`drive-iconen: ${relative(root, pad)}: ${e.code || e.message}`); }
    }
  }
  if (n) log(`drive-iconen: ${n} bestand(en) uit .git/refs en .venv verplaatst naar data/drive-iconen`);
  return n;
}
