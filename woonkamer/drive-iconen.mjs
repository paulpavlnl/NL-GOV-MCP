/**
 * Google Drive voor desktop zet desktop.ini (map-icoon) en soms kopieën als "main (1)" in .git/refs. Git leest die als
 * verwijzing en weigert dan elke fetch ("bad object refs/desktop.ini", 30-12-2026: update-taak lag stil).
 * Vóór elke ronde gaan ze daarom naar data/drive-iconen/<datum>/. Alleen .git/refs; werkbestanden en Drive blijven ongemoeid.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { basename, join, relative } from "node:path";

/** Een spatie mag niet in een ref-naam: "naam (1)" is dus altijd een kopie. */
export const isRommel = (pad) => {
  const naam = basename(pad);
  if (/ \(\d+\)$/.test(naam)) return true;
  return naam.toLowerCase() === "desktop.ini" && readFileSync(pad, "latin1").includes("GoogleDriveFS.exe");
};

function repos(map, diepte = 3) {
  if (existsSync(join(map, ".git", "refs"))) return [map];
  if (!diepte) return [];
  return readdirSync(map, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== "node_modules").flatMap((d) => repos(join(map, d.name), diepte - 1));
}

export function ruimOp(root, log = () => {}) {
  const basis = join(root, "repos");
  let n = 0;
  for (const dir of existsSync(basis) ? repos(basis) : []) {
    const refs = join(dir, ".git", "refs");
    for (const d of readdirSync(refs, { withFileTypes: true, recursive: true })) {
      const pad = join(d.parentPath ?? d.path, d.name);
      try {
        if (!d.isFile() || !isRommel(pad)) continue;
        const doel = join(root, "data", "drive-iconen", new Date().toISOString().slice(0, 10), relative(basis, pad).replace(".git", "git"));
        mkdirSync(join(doel, ".."), { recursive: true });
        copyFileSync(pad, doel);
        unlinkSync(pad);
        n++;
      } catch (e) { log(`drive-iconen: ${relative(basis, pad)}: ${e.code || e.message}`); }
    }
  }
  if (n) log(`drive-iconen: ${n} bestand(en) uit .git/refs verplaatst naar data/drive-iconen`);
  return n;
}
