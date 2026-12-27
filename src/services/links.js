// Applications reliées et destinations d'un membre : réglages, dialogue avec l'application, contrôle régulier.
// Rien ici ne nomme une application : toutes parlent le même protocole, décrit dans docs/TRANSMISSION.md.
import crypto from 'node:crypto';
import { q, tx } from '../db/index.js';
import { checkConfig, visibleConfig } from '../channels/index.js';
import { PLACES, describePlaces } from '../destinations/index.js';
import { decryptJson, encryptJson } from '../lib/crypto.js';
import { assertPublicUrl, safeRequest } from '../lib/net.js';
import { HttpError, jsonParse, needInt, needUuid, oneLine } from '../lib/util.js';
import { toOwner } from './deliver.js';
import { journal } from './events.js';
import { protocolOf } from './protocol-config.js';
import { linkBroken } from './messages.js';

export const PROTOCOL = 'icod-transmission/1';
const DAY = 86_400_000;
const linkContext = (id) => `link/${id}`;
const placeContext = (id) => `destination/${id}`;
export const linkConfig = (l) => decryptJson(l.config_e, linkContext(l.id));
export const placeConfig = (d) => decryptJson(d.config_e, placeContext(d.id));

// ---------------------------------------------------------------- dialogue avec l'application

/** Appelle l'application reliée. Ses messages d'erreur ne sont jamais repris tels quels : ils viennent d'ailleurs. */
export async function callApp({ url, token }, method, path = '', body) {
  let res;
  try {
    res = await safeRequest(url + path, { method, timeout: 120_000, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, `L’application ne répond pas (${err.name === 'TimeoutError' ? 'délai dépassé' : err.code || err.message}).`);
  }
  if ([401, 403].includes(res.status)) throw new HttpError(502, 'L’application refuse ce lien. Il a peut-être été révoqué.');
  if (!res.ok) throw new HttpError(502, `L’application a répondu ${res.status}.`);
  return res.json().catch(() => {
    throw new HttpError(502, 'Cette adresse ne parle pas le langage attendu. Vérifie le lien.');
  });
}
async function describe(cfg) {
  const m = await callApp(cfg, 'GET');
  if (m?.protocol !== PROTOCOL) throw new HttpError(502, 'Cette adresse ne parle pas le langage attendu. Vérifie le lien.');
  const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
  return {
    app: oneLine(m.app, 40) || new URL(cfg.url).hostname,
    account: oneLine(m.account, 80),
    sections: list(m.sections, 100).filter((s) => /^[\w-]{1,40}$/.test(s?.id)).map((s) => ({ id: s.id, label: oneLine(s.label, 60) || s.id, about: oneLine(s.about, 200) })),
    notes: list(m.notes, 10).map((n) => oneLine(n, 300)).filter(Boolean),
  };
}
/** Un lien de liaison : l'adresse de l'application, puis son jeton après « # ». */
async function parseLink(raw) {
  let u;
  try { u = new URL(oneLine(raw, 2000)); } catch {}
  const token = u?.hash.slice(1) || '';
  if (!/^[\w.~-]{20,500}$/.test(token) || u.search || u.username) throw new HttpError(400, 'Ce lien est incomplet. Copie-le en entier depuis l’application à relier.');
  u.hash = '';
  return { url: (await assertPublicUrl(u.href)).href.replace(/\/+$/, ''), token };
}

// ---------------------------------------------------------------- lecture

function mine(table, userId, rawId) {
  const row = q.one(`SELECT * FROM ${table} WHERE id = ? AND user_id = ?`, needUuid(rawId), userId);
  if (!row) throw new HttpError(404, 'Élément introuvable.');
  return row;
}
export const linkOf = (userId, id) => mine('links', userId, id);
const placeOf = (userId, id) => mine('destinations', userId, id);
const health = (r) => ({ enabled: !!r.enabled, checkedAt: r.checked_at, error: r.error });

export function listLinks(userId) {
  return {
    links: q.all('SELECT * FROM links WHERE user_id = ? ORDER BY created_at', userId).map((l) => {
      const { url, about } = linkConfig(l);
      const trial = q.one('SELECT id, status, size, error FROM exports WHERE link_id = ? AND released_at IS NULL', l.id);
      return {
        id: l.id, label: l.label, host: new URL(url).host, ...about, chosen: jsonParse(l.sections, []), delayHours: l.delay_hours, ...health(l),
        contacts: q.all('SELECT contact_id id FROM link_contacts WHERE link_id = ?', l.id).map((k) => k.id), trial: trial || null,
      };
    }),
    // Le nom des proches n'est pas un secret pour le serveur : c'est lui qui leur écrit.
    contacts: q.all('SELECT id, name FROM contacts WHERE user_id = ? ORDER BY created_at, rowid', userId),
    places: describePlaces(),
    destinations: q.all('SELECT * FROM destinations WHERE user_id = ? ORDER BY created_at', userId).map((d) => {
      const c = placeConfig(d);
      return { id: d.id, driver: d.driver, name: PLACES[d.driver]?.name || d.driver, label: d.label, ...health(d), ready: !PLACES[d.driver]?.authorize || !!c.refreshToken, config: PLACES[d.driver] ? visibleConfig(PLACES[d.driver], c) : {} };
    }),
  };
}

// ---------------------------------------------------------------- applications

function assertNotReleased(userId) {
  if (protocolOf(userId).status === 'released') throw new HttpError(409, 'Les transmissions ne se modifient plus après le déclenchement. Donne d’abord signe de vie.');
}
function room(table, userId) {
  if (q.one(`SELECT COUNT(*) n FROM ${table} WHERE user_id = ?`, userId).n >= 20) throw new HttpError(409, 'Tu en as déjà 20.');
}
function chooseContacts(userId, linkId, ids) {
  q.run('DELETE FROM link_contacts WHERE link_id = ?', linkId);
  for (const id of new Set(Array.isArray(ids) ? ids : [])) {
    if (!q.one('SELECT 1 FROM contacts WHERE id = ? AND user_id = ?', needUuid(id), userId)) throw new HttpError(400, 'Proche inconnu.');
    q.run('INSERT INTO link_contacts (link_id, contact_id) VALUES (?, ?)', linkId, id);
  }
}

export async function createLink(userId, b) {
  assertNotReleased(userId);
  room('links', userId);
  const cfg = await parseLink(b.link);
  const about = await describe(cfg);
  const id = crypto.randomUUID();
  tx(() => {
    q.run('INSERT INTO links (id, user_id, label, config_e, checked_at, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, userId, about.app, encryptJson({ ...cfg, about }, linkContext(id)), Date.now(), Date.now());
    chooseContacts(userId, id, q.all('SELECT id FROM contacts WHERE user_id = ?', userId).map((k) => k.id));
  });
  return id;
}

export async function updateLink(userId, rawId, b) {
  assertNotReleased(userId);
  const l = linkOf(userId, rawId);
  const old = linkConfig(l);
  const cfg = b.link ? await parseLink(b.link) : old;
  const about = b.link ? await describe(cfg) : old.about;
  const known = about.sections.map((s) => s.id);
  const chosen = (Array.isArray(b.sections) ? b.sections : jsonParse(l.sections, [])).filter((s) => known.includes(s));
  if (Array.isArray(b.sections) && known.length && !chosen.length) throw new HttpError(400, 'Choisis au moins un contenu à transmettre.');
  const delay = needInt(b.delayHours ?? l.delay_hours, 0, 24 * 366, 'Délai en heures');
  assertNotReleased(userId); // l'échange avec l'application a pris du temps
  tx(() => {
    q.run(
      'UPDATE links SET label = ?, enabled = ?, delay_hours = ?, sections = ?, config_e = ? WHERE id = ?',
      oneLine(b.label ?? l.label, 60) || about.app, b.enabled ?? !!l.enabled, delay, JSON.stringify(chosen.length === known.length ? [] : chosen), encryptJson({ ...cfg, about }, linkContext(l.id)), l.id
    );
    if (b.link) noteHealth('links', l.id, null);
    if (Array.isArray(b.contacts)) chooseContacts(userId, l.id, b.contacts);
  });
}
export function deleteLink(userId, rawId) {
  assertNotReleased(userId);
  q.run('DELETE FROM links WHERE id = ?', linkOf(userId, rawId).id);
}

// ---------------------------------------------------------------- destinations

const patchPlace = (id, extra) => {
  const d = q.one('SELECT * FROM destinations WHERE id = ?', id);
  if (d) q.run('UPDATE destinations SET config_e = ? WHERE id = ?', encryptJson({ ...placeConfig(d), ...extra }, placeContext(id)), id);
};
/** Ce qu'une destination doit retenir d'elle-même (dossier créé…). */
export const placeSaver = (id) => (extra) => patchPlace(id, extra);

export async function createPlace(userId, b) {
  assertNotReleased(userId);
  room('destinations', userId);
  const d = Object.hasOwn(PLACES, b.driver) ? PLACES[b.driver] : null;
  if (!d) throw new HttpError(400, 'Cette destination n’existe pas.');
  const cfg = checkConfig(d, b.config);
  if (!d.authorize) await d.check(cfg);
  const id = crypto.randomUUID();
  q.run('INSERT INTO destinations (id, user_id, driver, label, config_e, checked_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, userId, d.id, oneLine(b.label, 60) || d.name, encryptJson(cfg, placeContext(id)), d.authorize ? null : Date.now(), Date.now());
  return id;
}
export async function updatePlace(userId, rawId, b) {
  assertNotReleased(userId);
  const row = placeOf(userId, rawId);
  const d = PLACES[row.driver];
  if (!d) throw new HttpError(409, 'Cette destination n’existe plus : supprime-la.');
  const old = placeConfig(row);
  const cfg = b.config ? checkConfig(d, b.config, old) : old;
  // Une autorisation ne vaut que pour le client qui l'a demandée.
  const same = d.fields.every((f) => cfg[f.key] === old[f.key]);
  if (!same && !d.authorize) await d.check(cfg);
  q.run('UPDATE destinations SET label = ?, enabled = ?, config_e = ? WHERE id = ?', oneLine(b.label ?? row.label, 60) || d.name, b.enabled ?? !!row.enabled, encryptJson(same ? old : cfg, placeContext(row.id)), row.id);
  if (!same) noteHealth('destinations', row.id, null);
}
export function deletePlace(userId, rawId) {
  assertNotReleased(userId);
  q.run('DELETE FROM destinations WHERE id = ?', placeOf(userId, rawId).id);
}
export async function startAuthorization(userId, rawId) {
  const row = placeOf(userId, rawId);
  const flow = PLACES[row.driver]?.authorize;
  if (!flow) throw new HttpError(400, 'Cette destination ne demande aucune autorisation.');
  const pending = await flow.start(placeConfig(row));
  patchPlace(row.id, { pending });
  return { code: pending.code, url: pending.url, wait: pending.wait };
}
export async function finishAuthorization(userId, rawId) {
  const row = placeOf(userId, rawId);
  const cfg = placeConfig(row);
  if (!cfg.pending) throw new HttpError(409, 'Aucune autorisation n’est en cours.');
  const granted = await PLACES[row.driver].authorize.finish(cfg, cfg.pending);
  if (!granted) return { done: false };
  patchPlace(row.id, { ...granted, pending: undefined });
  await testPlace(userId, rawId);
  return { done: true };
}

// ---------------------------------------------------------------- contrôle

function noteHealth(table, id, error) {
  const now = Date.now();
  if (error) q.run(`UPDATE ${table} SET checked_at = ?, error = ?, fail_since = COALESCE(fail_since, ?) WHERE id = ?`, now, error, now, id);
  else q.run(`UPDATE ${table} SET checked_at = ?, error = NULL, fail_since = NULL, alerted = 0 WHERE id = ?`, now, id);
}
const why = (err) => {
  if (err instanceof HttpError) return err.message;
  console.error('[transmission]', err);
  return 'Erreur inattendue.';
};
async function probe(table, id, fn) {
  try {
    await fn();
    noteHealth(table, id, null);
  } catch (err) {
    noteHealth(table, id, why(err));
    throw err;
  }
}
const probeLink = (l) =>
  probe('links', l.id, async () => {
    const cfg = linkConfig(l);
    const about = await describe(cfg);
    // Le lien a pu être remplacé pendant l'appel : ne pas remettre l'ancien.
    q.run('UPDATE links SET config_e = ? WHERE id = ? AND config_e = ?', encryptJson({ ...cfg, about }, linkContext(l.id)), l.id, l.config_e);
  });
const probePlace = (d) => probe('destinations', d.id, () => PLACES[d.driver].check(placeConfig(d), placeSaver(d.id)));
export const testLink = (userId, id) => probeLink(linkOf(userId, id));
export function testPlace(userId, id) {
  const d = placeOf(userId, id);
  if (!PLACES[d.driver]) throw new HttpError(409, 'Cette destination n’existe plus : supprime-la.');
  return probePlace(d);
}

/**
 * Une liaison sert peut-être dans dix ans : elle est essayée chaque semaine, chaque jour si elle est en panne.
 * Une panne de plus d'un jour est signalée une fois, tant que la personne est là pour la réparer.
 */
export async function checkAll(now) {
  for (const [table, run] of [['links', probeLink], ['destinations', probePlace]]) {
    const due = q.all(
      `SELECT x.* FROM ${table} x JOIN users u ON u.id = x.user_id JOIN protocols p ON p.user_id = x.user_id
       WHERE u.disabled = 0 AND x.enabled = 1 AND p.status <> 'released' AND x.checked_at IS NOT NULL AND x.checked_at <= ? - CASE WHEN x.fail_since IS NULL THEN ${7 * DAY} ELSE ${DAY} END`,
      now
    );
    for (const row of due) {
      if (table === 'destinations' && !PLACES[row.driver]) continue;
      await run(row).catch(() => {});
      const r = q.one(`SELECT * FROM ${table} WHERE id = ?`, row.id);
      if (!r?.fail_since || r.alerted || Date.now() - r.fail_since < DAY) continue;
      const user = q.one('SELECT * FROM users WHERE id = ?', r.user_id);
      if (!(await toOwner(user, linkBroken({ name: user.name, label: r.label, why: r.error })))) continue;
      q.run(`UPDATE ${table} SET alerted = 1 WHERE id = ?`, r.id);
      journal(user.id, 'link_failed', `${r.label} : ${r.error}`);
    }
  }
}
