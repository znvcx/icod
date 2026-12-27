// Assemble l'ouvreuse hors ligne : une seule page, sans dépendance, avec la même cryptographie que l'application.
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p) => fs.readFileSync(at(p), 'utf8').replaceAll('\r\n', '\n');

function stripExports(source) {
  if (/^\s*import\b/m.test(source)) throw new Error('public/js/crypto.js ne doit pas contenir d’import (partagé avec l’ouvreuse hors ligne).');
  if (/^\s*export\s+(?:default\b|\{|\*)/m.test(source)) throw new Error('public/js/crypto.js ne doit utiliser que des exports nommés simples (export function / const / async function).');
  return source.replace(/^export (?=(?:async\s+)?(?:function|const|let|class)\b)/gm, '');
}

function checkScripts(html) {
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  if (!scripts.length) throw new Error('Aucun bloc <script> trouvé dans docs/ouvreuse.html.');
  for (const [, code] of scripts) {
    new vm.Script(code, { filename: 'docs/ouvreuse.html' });
  }
}

export function build() {
  const html = read('scripts/offline.html').replace('/*CRYPTO*/', () => stripExports(read('public/js/crypto.js')));
  checkScripts(html);
  return html;
}
export const current = () => read('docs/ouvreuse.html');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  fs.writeFileSync(at('docs/ouvreuse.html'), build());
  console.log('docs/ouvreuse.html est à jour.');
}
