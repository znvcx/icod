import { safeRequest } from '../lib/net.js';
import { HttpError } from '../lib/util.js';
import { basic } from '../channels/_http.js';

const WHY = { 401: 'identifiant ou mot de passe refusé.', 403: 'accès refusé à ce dossier.', 404: 'dossier introuvable.', 409: 'le dossier parent n’existe pas.', 507: 'espace plein.' };
const at = (c, ...path) => [c.url.replace(/\/+$/, ''), ...path.map(encodeURIComponent)].join('/');

async function call(c, method, url, { body, headers, timeout = 30_000, accept = [] } = {}) {
  let res;
  try {
    res = await safeRequest(url, { method, body, timeout, headers: { Authorization: basic(c.user, c.password), ...headers } });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, `Le serveur WebDAV ne répond pas (${err.code || err.message}).`);
  }
  if (!res.ok && !accept.includes(res.status)) throw new HttpError(502, `WebDAV : ${WHY[res.status] || `réponse ${res.status}.`}`);
}
// 405 : le dossier existe déjà.
const folder = (c, name) => call(c, 'MKCOL', at(c, name), { accept: [405] });

export default {
  id: 'webdav', name: 'WebDAV', about: 'Nextcloud, kDrive, Synology et tout serveur WebDAV.',
  fields: [
    { key: 'url', label: 'Adresse WebDAV', type: 'url', required: true, target: true, placeholder: 'https://nuage.exemple.org/remote.php/dav/files/camille', help: 'Le dossier doit exister. ICOD y crée le sien.' },
    { key: 'user', label: 'Identifiant', type: 'text', required: true },
    { key: 'password', label: 'Mot de passe d’application', type: 'secret', required: true, help: 'Crée-en un exprès : il continuera de marcher si tu changes ton mot de passe.' },
    { key: 'link', label: 'Lien de partage pour tes proches', type: 'url', help: 'Facultatif. Le lien du dossier partagé, affiché à tes proches avec l’export.' },
  ],
  /** Écrit puis efface un petit fichier : une lecture ne prouverait pas qu'on peut déposer. */
  async check(c) {
    await folder(c, 'ICOD');
    const url = at(c, 'ICOD', '.essai-icod.txt');
    await call(c, 'PUT', url, { body: 'Essai ICOD', headers: { 'Content-Type': 'text/plain' } });
    await call(c, 'DELETE', url, { accept: [404] });
  },
  async put(c, { name, size, stream }) {
    await folder(c, 'ICOD');
    const url = at(c, 'ICOD', name);
    try {
      await call(c, 'PUT', url, { body: stream, timeout: 1_800_000, headers: { 'Content-Length': size, 'Content-Type': 'application/octet-stream' } });
    } catch (err) {
      await call(c, 'DELETE', url, { accept: [404] }).catch(() => {}); // pas de fichier tronqué
      throw err;
    }
    return { ref: name, url: c.link || '' };
  },
  remove: (c, ref) => call(c, 'DELETE', at(c, 'ICOD', ref), { accept: [404] }),
};
