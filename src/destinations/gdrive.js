// Google Drive, avec le client OAuth du membre. Le parcours « appareil » n'a besoin d'aucune adresse de retour :
// il marche aussi sur une instance locale. La portée drive.file ne donne accès qu'aux fichiers créés par ICOD.
import { safeRequest } from '../lib/net.js';
import { HttpError } from '../lib/util.js';

export const GOOGLE = { auth: 'https://oauth2.googleapis.com', api: 'https://www.googleapis.com' };
const FOLDER = 'application/vnd.google-apps.folder';
const EXPIRED = 'L’autorisation Google a expiré ou a été retirée. Autorise de nouveau l’accès.';

async function call(url, options) {
  let res;
  try {
    res = await safeRequest(url, { timeout: 30_000, ...options });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, `Google ne répond pas (${err.code || err.message}).`);
  }
  return { res, data: await res.json().catch(() => ({})) };
}
const form = (path, values) => call(GOOGLE.auth + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(values).toString() });

async function access(c) {
  if (!c.refreshToken) throw new HttpError(409, 'Autorise d’abord l’accès à ton Google Drive.');
  const { res, data } = await form('/token', { client_id: c.clientId, client_secret: c.clientSecret, refresh_token: c.refreshToken, grant_type: 'refresh_token' });
  if (data.error === 'invalid_grant') throw new HttpError(502, EXPIRED);
  if (!res.ok || !data.access_token) throw new HttpError(502, `Google refuse la connexion (${data.error || res.status}).`);
  return data.access_token;
}
async function drive(token, method, path, { body, accept = [] } = {}) {
  const { res, data } = await call(GOOGLE.api + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  if (!res.ok && !accept.includes(res.status)) throw new HttpError(502, `Google Drive : ${data.error?.message || `réponse ${res.status}`}`);
  return { status: res.status, ok: res.ok, data };
}
const mkdir = async (token, name, parent) => (await drive(token, 'POST', '/drive/v3/files?fields=id', { body: { name, mimeType: FOLDER, ...(parent && { parents: [parent] }) } })).data.id;

/** Dossier « ICOD » du Drive : celui d'avant s'il existe encore, sinon un nouveau. */
async function root(token, c, save) {
  if (c.folder) {
    const { ok, data } = await drive(token, 'GET', `/drive/v3/files/${encodeURIComponent(c.folder)}?fields=id,trashed`, { accept: [404] });
    if (ok && !data.trashed) return c.folder;
  }
  const folder = await mkdir(token, 'ICOD');
  save?.({ folder });
  return folder;
}
async function share(token, id, emailAddress) {
  const add = (notify) => drive(token, 'POST', `/drive/v3/files/${id}/permissions?sendNotificationEmail=${notify}`, { body: { type: 'user', role: 'reader', emailAddress }, accept: notify ? [] : [400, 403] });
  // Une adresse sans compte Google exige l'invitation de Google ; les autres s'en passent, ICOD écrit déjà.
  if (!(await add(false)).ok) await add(true);
}

export default {
  id: 'gdrive', name: 'Google Drive', about: 'Un dossier de ton Drive, partagé avec les proches choisis.',
  site: 'https://console.cloud.google.com/apis/credentials',
  steps: [
    'Dans la console Google Cloud, crée un projet et active l’API Google Drive.',
    'Écran de consentement : ajoute la portée drive.file, puis passe l’application « En production ». En mode test, l’autorisation meurt après sept jours.',
    'Crée un identifiant OAuth de type « Téléviseurs et appareils à saisie limitée », et copie ses deux valeurs ici.',
  ],
  fields: [
    { key: 'clientId', label: 'ID client', type: 'text', required: true, placeholder: '….apps.googleusercontent.com' },
    { key: 'clientSecret', label: 'Code secret du client', type: 'secret', required: true },
  ],
  authorize: {
    async start(c) {
      const { res, data } = await form('/device/code', { client_id: c.clientId, scope: 'https://www.googleapis.com/auth/drive.file' });
      if (!res.ok || !data.device_code) throw new HttpError(502, `Google refuse cet identifiant (${data.error || res.status}). Vérifie son type.`);
      return { device: data.device_code, until: Date.now() + data.expires_in * 1000, code: data.user_code, url: data.verification_url, wait: Math.max(5, data.interval || 5) };
    },
    /** null tant que la personne n'a pas répondu. */
    async finish(c, pending) {
      if (pending.until < Date.now()) throw new HttpError(410, 'Ce code a expiré. Recommence l’autorisation.');
      const { data } = await form('/token', { client_id: c.clientId, client_secret: c.clientSecret, device_code: pending.device, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
      if (['authorization_pending', 'slow_down'].includes(data.error)) return null;
      if (!data.refresh_token) throw new HttpError(502, data.error === 'access_denied' ? 'L’accès a été refusé.' : `Google n’a pas donné d’autorisation (${data.error || 'réponse vide'}).`);
      return { refreshToken: data.refresh_token };
    },
  },
  /** L'échange du jeton suffit à prouver l'autorisation, et l'empêche d'expirer faute d'usage. */
  async check(c, save) {
    const token = await access(c);
    await root(token, c, save);
  },
  async put(c, { folder, name, size, stream, emails }, save) {
    const token = await access(c);
    // Un dossier par export : le retirer retire aussi l'accès des proches.
    const id = await mkdir(token, folder, await root(token, c, save));
    try {
      const { res, data } = await call(`${GOOGLE.api}/upload/drive/v3/files?uploadType=resumable&fields=id`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Upload-Content-Length': size }, body: JSON.stringify({ name, parents: [id] }),
      });
      const session = res.headers.location;
      if (!res.ok || !session) throw new HttpError(502, `Google Drive : ${data.error?.message || `réponse ${res.status}`}`);
      if (new URL(session).origin !== new URL(GOOGLE.api).origin) throw new HttpError(502, 'Google Drive a donné une adresse inattendue.');
      const sent = await call(session, { method: 'PUT', headers: { 'Content-Length': size }, body: stream, timeout: 1_800_000 });
      if (!sent.res.ok) throw new HttpError(502, `Google Drive : ${sent.data.error?.message || `réponse ${sent.res.status}`}`);
      // Une adresse refusée ne prive pas les autres : ce proche garde sa page ICOD.
      const shared = await Promise.allSettled(emails.map((email) => share(token, id, email)));
      if (emails.length && shared.every((r) => r.status === 'rejected')) throw shared[0].reason;
    } catch (err) {
      await drive(token, 'DELETE', `/drive/v3/files/${id}`, { accept: [404] }).catch(() => {});
      throw err;
    }
    return { ref: id, url: `https://drive.google.com/drive/folders/${encodeURIComponent(id)}` };
  },
  async remove(c, ref) {
    await drive(await access(c), 'DELETE', `/drive/v3/files/${encodeURIComponent(ref)}`, { accept: [404] });
  },
};
