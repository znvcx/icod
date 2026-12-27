/**
 * Les exports des applications reliées, du déclenchement à la page du proche.
 *
 *   déclenchement → délai → demande à l'application → récupération → page du proche → copies (Drive, WebDAV)
 *
 * Règles à ne pas casser :
 * - rien n'est demandé à l'application avant le déclenchement et la fin du délai ;
 * - un signe de vie efface tout, copies déposées comprises. Chaque attente revérifie que l'export existe encore ;
 * - la page du proche ne dépend d'aucune destination : une copie en panne ne retarde pas l'annonce plus d'un essai ;
 * - ces transferts sont longs : ils ne passent jamais par la veille, qui doit pouvoir envoyer ses rappels.
 */
import crypto from 'node:crypto';
import { q, tx } from '../db/index.js';
import { PLACES } from '../destinations/index.js';
import { decrypt, decryptBytes, encrypt, encryptBytes } from '../lib/crypto.js';
import { safeDownload } from '../lib/net.js';
import { HttpError, jsonParse, needUuid, oneLine } from '../lib/util.js';
import { backoff, enqueue, onJob } from './deliver.js';
import { journal } from './events.js';
import { callApp, checkAll, linkConfig, linkOf, placeConfig, placeSaver } from './links.js';
import { getSetting } from './settings.js';

const PART = 4 * 1024 * 1024;
const TRIES = 200; // environ sept semaines, comme pour les messages aux proches
const BUILD_LIMIT = 6 * 3_600_000;
const partContext = (id, n) => `export/${id}/${n}`;
const refContext = (id, place) => `export-copy/${id}/${place}`;
const find = (id) => q.one('SELECT * FROM exports WHERE id = ?', id);

// ---------------------------------------------------------------- cycle de vie, appelé par le déroulé

/** Au déclenchement (dans sa transaction) : un export par application reliée, après son délai. */
export function scheduleExports(user, now) {
  for (const l of q.all('SELECT * FROM links WHERE user_id = ? AND enabled = 1 AND EXISTS (SELECT 1 FROM link_contacts WHERE link_id = links.id)', user.id)) {
    q.run('INSERT INTO exports (id, user_id, link_id, released_at, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?)', crypto.randomUUID(), user.id, l.id, now, now + l.delay_hours * 3_600_000, now);
  }
}
const retire = (userId, place, ref) => enqueue(userId, 'export_cleanup', { place, ref });
/** Au retour de la personne (dans sa transaction) : les exports disparaissent, ici et dans les destinations. */
export function withdrawExports(user) {
  for (const c of q.all('SELECT c.* FROM export_copies c JOIN exports e ON e.id = c.export_id WHERE e.user_id = ? AND e.released_at IS NOT NULL AND c.ref_e IS NOT NULL', user.id)) retire(user.id, c.destination_id, decrypt(c.ref_e, refContext(c.export_id, c.destination_id)));
  q.run('DELETE FROM exports WHERE user_id = ? AND released_at IS NOT NULL', user.id);
}

/** Essai : le même export, pour le titulaire seul. Rien n'est déposé, personne n'est prévenu. */
export function rehearseExport(userId, linkId) {
  const l = linkOf(userId, linkId);
  tx(() => {
    q.run('DELETE FROM exports WHERE link_id = ? AND released_at IS NULL', l.id);
    q.run('INSERT INTO exports (id, user_id, link_id, next_at, created_at) VALUES (?, ?, ?, ?, ?)', crypto.randomUUID(), userId, l.id, Date.now(), Date.now());
  });
}

// ---------------------------------------------------------------- lecture

export function trialOf(userId, rawId) {
  const e = q.one("SELECT * FROM exports WHERE id = ? AND user_id = ? AND released_at IS NULL AND status = 'ready'", needUuid(rawId), userId);
  if (!e) throw new HttpError(404, 'Cet essai n’existe plus. Relance-le.');
  return e;
}
const FOR_CONTACT = 'SELECT e.*, l.label FROM exports e JOIN links l ON l.id = e.link_id JOIN link_contacts k ON k.link_id = l.id WHERE k.contact_id = ? AND e.released_at IS NOT NULL';
const copiesOf = (id) => q.all("SELECT d.label, c.url FROM export_copies c JOIN destinations d ON d.id = c.destination_id WHERE c.export_id = ? AND c.status = 'done' AND c.url <> '' ORDER BY d.created_at", id);
export const exportsFor = (contactId) => q.all(`${FOR_CONTACT} ORDER BY e.created_at`, contactId).map((e) => ({ id: e.id, label: e.label, status: e.status, name: e.name, size: e.size, copies: e.status === 'ready' ? copiesOf(e.id) : [] }));
export function readyExport(contactId, rawId) {
  const e = q.one(`${FOR_CONTACT} AND e.id = ? AND e.status = 'ready'`, contactId, needUuid(rawId));
  if (!e) throw new HttpError(404, 'Ce dossier n’est pas accessible.');
  return { ...e, copies: copiesOf(e.id) };
}

async function* parts(e) {
  for (let n = 0, sent = 0; sent < e.size; n++) {
    const row = q.one('SELECT data FROM export_parts WHERE export_id = ? AND n = ?', e.id, n);
    if (!row) throw new HttpError(410, 'Cet export vient d’être retiré.');
    const data = decryptBytes(row.data, partContext(e.id, n));
    sent += data.length;
    yield data;
  }
}
export async function sendExport(res, e) {
  res.type('application/octet-stream').set('Content-Length', String(e.size));
  try {
    for await (const chunk of parts(e)) {
      if (res.destroyed) return;
      if (!res.write(chunk)) await new Promise((next) => ['drain', 'close'].forEach((x) => res.once(x, next)));
    }
    res.end();
  } catch (err) {
    console.error('[export]', err);
    res.destroy(); // un fichier coupé doit échouer, pas paraître entier
  }
}

// ---------------------------------------------------------------- moteur

let running = null;
/** Un passage complet. Un seul à la fois, à côté de la veille. */
export const runExports = (now = Date.now()) => (running ??= pass(now).finally(() => (running = null)));
async function pass(now) {
  q.run('DELETE FROM exports WHERE released_at IS NULL AND created_at < ?', now - 86_400_000);
  const active = "JOIN users u ON u.id = e.user_id WHERE u.disabled = 0 AND";
  for (const { id } of q.all(`SELECT e.id FROM exports e ${active} e.status IN ('waiting', 'building') AND e.next_at <= ? ORDER BY e.next_at`, now)) await attempt(id);
  for (const c of q.all(`SELECT c.* FROM export_copies c JOIN exports e ON e.id = c.export_id ${active} c.status = 'waiting' AND c.next_at <= ? ORDER BY c.next_at`, now)) await deposit(c);
  for (const { id } of q.all(`SELECT e.id FROM exports e ${active} e.status = 'ready' AND e.released_at IS NOT NULL AND e.announced = 0`)) announce(id);
  await checkAll(now);
}
const reason = (err) => {
  if (err instanceof HttpError) return err.message;
  console.error('[export]', err);
  return `Transfert interrompu (${err.code || err.name}).`;
};

async function attempt(id) {
  const e = find(id);
  const link = e && q.one('SELECT * FROM links WHERE id = ?', e.link_id);
  if (!link) return;
  try {
    await advance(e, link, linkConfig(link));
  } catch (err) {
    if (!find(id)) return; // retour de la personne pendant l'échange
    const attempts = e.attempts + 1;
    const why = reason(err);
    const over = attempts >= (e.released_at ? TRIES : 1);
    tx(() => {
      q.run('DELETE FROM export_parts WHERE export_id = ?', id);
      q.run('UPDATE exports SET status = ?, attempts = ?, error = ?, next_at = ? WHERE id = ?', over ? 'failed' : 'waiting', attempts, why, Date.now() + backoff(attempts), id);
      if (over && e.released_at) journal(e.user_id, 'export_failed', `${link.label} : ${why}`);
    });
  }
}

async function advance(e, link, app) {
  let state;
  const path = () => `/exports/${encodeURIComponent(state.id)}`;
  const max = getSetting('maxExportMb') * 1048576;
  if (e.status === 'waiting') {
    // Redemander avec le même identifiant est sans risque : l'application rend l'export déjà préparé.
    state = await callApp(app, 'POST', '/exports', { request: e.id, reason: e.released_at ? 'release' : 'trial', sections: jsonParse(link.sections, []), max_bytes: max });
    if (!/^[\w-]{1,100}$/.test(state?.id)) throw new HttpError(502, 'L’application a donné une réponse inattendue.');
    if (!q.run("UPDATE exports SET status = 'building', remote_id = ? WHERE id = ?", state.id, e.id).changes) return;
  } else state = { ...(await callApp(app, 'GET', `/exports/${encodeURIComponent(e.remote_id)}`)), id: e.remote_id };
  if (state.status === 'building') {
    if (Date.now() - Math.max(e.created_at, e.next_at) > BUILD_LIMIT) throw new HttpError(504, 'L’application met trop de temps à préparer l’export.');
    q.run('UPDATE exports SET next_at = ? WHERE id = ?', e.status === 'waiting' ? Date.now() : e.next_at, e.id);
    return;
  }
  if (state.status !== 'ready') throw new HttpError(502, 'L’application n’a pas pu préparer l’export.');
  if (!(state.size > 0 && Number.isSafeInteger(state.size)) || !/^[0-9a-f]{64}$/.test(state.sha256)) throw new HttpError(502, 'L’application a donné une réponse inattendue.');
  if (state.size > max) throw new HttpError(413, 'L’export dépasse la taille autorisée sur ce serveur.');
  await download(e, app, path(), state);
  if (!find(e.id)) return;
  tx(() => {
    q.run("UPDATE exports SET status = 'ready', name = ?, size = ?, error = NULL WHERE id = ?", fileName(state.name, link.label), state.size, e.id);
    if (e.released_at) for (const d of q.all('SELECT id FROM destinations WHERE user_id = ? AND enabled = 1', e.user_id)) q.run('INSERT OR IGNORE INTO export_copies (export_id, destination_id, next_at) VALUES (?, ?, ?)', e.id, d.id, 0);
  });
  // L'application n'a plus de raison de garder sa copie ; elle l'effacera de toute façon.
  callApp(app, 'DELETE', path()).catch(() => {});
}
const fileName = (name, label) => oneLine(name, 120).replace(/[\\/:*?"<>|]/g, '-').replace(/^\.+/, '') || `${label}.zip`;

async function download(e, app, path, { size, sha256 }) {
  const res = await safeDownload(`${app.url}${path}/file`, { headers: { Authorization: `Bearer ${app.token}` }, maxBytes: size });
  if (!res.ok) throw new HttpError(502, `L’application a répondu ${res.status}.`);
  const hash = crypto.createHash('sha256');
  let n = 0;
  let total = 0;
  let held = [];
  let room = 0;
  const flush = () => {
    if (!room) return true;
    const data = encryptBytes(Buffer.concat(held), partContext(e.id, n));
    held = [];
    room = 0;
    // Aucune ligne écrite : l'export a été retiré entre-temps.
    return q.run('INSERT INTO export_parts (export_id, n, data) SELECT id, ?, ? FROM exports WHERE id = ?', n++, data, e.id).changes > 0;
  };
  q.run('DELETE FROM export_parts WHERE export_id = ?', e.id);
  for await (const chunk of res.body) {
    hash.update(chunk);
    total += chunk.length;
    held.push(chunk);
    room += chunk.length;
    if (room >= PART && !flush()) return;
  }
  if (!flush()) return;
  if (total !== size || hash.digest('hex') !== sha256) throw new HttpError(502, 'L’export est arrivé incomplet.');
}

async function deposit(c) {
  const e = find(c.export_id);
  const d = q.one('SELECT * FROM destinations WHERE id = ? AND enabled = 1', c.destination_id);
  if (!e || !d || !PLACES[d.driver]) return;
  const { label } = q.one('SELECT label FROM links WHERE id = ?', e.link_id);
  const emails = q.all("SELECT DISTINCT c.email FROM contacts c JOIN link_contacts k ON k.contact_id = c.id WHERE k.link_id = ? AND c.email <> ''", e.link_id).map((k) => k.email);
  try {
    const dot = e.name.lastIndexOf('.');
    // Un nom unique : le retrait n'effacera jamais un fichier que la personne aurait déposé elle-même.
    const name = dot > 0 ? `${e.name.slice(0, dot)} ${e.id.slice(0, 8)}${e.name.slice(dot)}` : `${e.name} ${e.id.slice(0, 8)}`;
    const { ref, url } = await PLACES[d.driver].put(placeConfig(d), { folder: label, name, size: e.size, stream: parts(e), emails }, placeSaver(d.id));
    if (!q.run("UPDATE export_copies SET status = 'done', ref_e = ?, url = ?, error = NULL WHERE export_id = ? AND destination_id = ?", encrypt(ref, refContext(e.id, d.id)), url, e.id, d.id).changes) retire(e.user_id, d.id, ref);
  } catch (err) {
    const attempts = c.attempts + 1;
    const why = reason(err);
    const over = attempts >= TRIES;
    if (q.run('UPDATE export_copies SET status = ?, attempts = ?, error = ?, next_at = ? WHERE export_id = ? AND destination_id = ?', over ? 'failed' : 'waiting', attempts, why, Date.now() + backoff(attempts), e.id, d.id).changes && over) journal(e.user_id, 'export_failed', `${d.label} : ${why}`);
  }
}

function announce(id) {
  const e = find(id);
  if (!e) return;
  tx(() => {
    q.run('UPDATE exports SET announced = 1 WHERE id = ?', id);
    for (const k of q.all('SELECT contact_id FROM link_contacts WHERE link_id = ?', e.link_id)) enqueue(e.user_id, 'contact', { contact: k.contact_id, type: 'exported', export: id }, { dedupe: `export:${id}:${k.contact_id}`, release: true });
    journal(e.user_id, 'exported', q.one('SELECT label FROM links WHERE id = ?', e.link_id).label);
  });
}

export function registerExportJob() {
  onJob(
    'export_cleanup',
    40,
    async ({ place, ref }) => {
      const d = q.one('SELECT * FROM destinations WHERE id = ?', place);
      if (d && PLACES[d.driver]) await PLACES[d.driver].remove(placeConfig(d), ref);
    },
    (_p, user, why) => journal(user.id, 'export_failed', `Une copie déposée reste à retirer à la main : ${why}`)
  );
}
