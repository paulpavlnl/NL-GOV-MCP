// Dossier inlezen via de API zonder de connector (als een sessie de tool dossier_inlezen niet heeft):
//   node beheer.mjs vraag script dossier-inlezen.mjs <tellen|direct|goedkoop|stand> <mapnaam in base64url> [proef]
// Zelfde code en stand als de tool (repo workflowy-mcp, voorwerk/inlezen.mjs). Drukt de stand af, geen sleutels.
import { pathToFileURL } from 'node:url';
const [wijze, naam, proef] = process.argv.slice(2);
const { inlezen } = await import(pathToFileURL('C:\\mcp\\repos\\workflowy\\voorwerk\\inlezen.mjs').href);
const r = await inlezen({ wijze, dossier: Buffer.from(naam || '', 'base64url').toString('utf8'), proef: proef === 'proef' });
delete r.proef_tekst; // staat in data\voorwerk\inlezen\<sleutel>\proef.md
console.log(JSON.stringify(r, null, 1));
process.exit(0);
