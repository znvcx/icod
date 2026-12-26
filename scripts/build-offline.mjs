// Assemble l'ouvreuse hors ligne : une seule page, sans dépendance, avec la même cryptographie que l'application.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p) => fs.readFileSync(at(p), 'utf8').replaceAll('\r\n', '\n');
export const build = () => read('scripts/offline.html').replace('/*CRYPTO*/', () => read('public/js/crypto.js').replace(/^export /gm, ''));
export const current = () => read('docs/ouvreuse.html');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  fs.writeFileSync(at('docs/ouvreuse.html'), build());
  console.log('docs/ouvreuse.html est à jour.');
}
