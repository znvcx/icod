// Logique métier des canaux d'envoi, automatisations et jetons d'API d'un membre.
import crypto from 'node:crypto';
import { q } from '../db/index.js';
import { DRIVERS, describeDrivers, checkConfig, visibleConfig } from '../channels/index.js';
import { encryptJson, decryptJson, randomToken, sha256 } from '../lib/crypto.js';
import { assertPublicUrl } from '../lib/net.js';
import { HttpError, cleanText, jsonParse, needInt, needUuid, oneLine } from '../lib/util.js';
import { channelContext, sendVia, kindOf } from './deliver.js';
import { EVENTS, automationContext, runAutomation } from './events.js';
import { trialMessage } from './messages.js';
import { getSetting } from './settings.js';

export const SCOPES = { checkin: 'Donner signe de vie', status: 'Lire l’état de la veille', pause: 'Mettre en pause et reprendre', ask: 'Demander un signe de vie tout de suite' };

function channelOf(userId, rawId) {
  const row = q.one('SELECT * FROM channels WHERE id = ? AND user_id = ?', needUuid(rawId), userId);
  if (!row) throw new HttpError(404, 'Élément introuvable.');
  return row;
}

function automationOf(userId, rawId) {
  const row = q.one('SELECT * FROM automations WHERE id = ? AND user_id = ?', needUuid(rawId), userId);
  if (!row) throw new HttpError(404, 'Élément introuvable.');
  return row;
}

function tokenOf(userId, rawId) {
  const row = q.one('SELECT * FROM tokens WHERE id = ? AND user_id = ?', needUuid(rawId), userId);
  if (!row) throw new HttpError(404, 'Élément introuvable.');
  return row;
}

export function listConnections(userId) {
  const hidden = getSetting('drivers');
  return {
    drivers: describeDrivers().filter((d) => !hidden.includes(d.id)),
    events: Object.fromEntries(Object.entries(EVENTS).map(([k, v]) => [k, v.label])),
    scopes: SCOPES,
    channels: q.all('SELECT * FROM channels WHERE user_id = ? ORDER BY position, created_at', userId).map((c) => ({
      id: c.id, driver: c.driver, name: DRIVERS[c.driver]?.name || c.driver, kind: kindOf(c), label: c.label, enabled: !!c.enabled, okAt: c.ok_at, error: c.error,
      fields: DRIVERS[c.driver]?.fields || [], config: DRIVERS[c.driver] ? visibleConfig(DRIVERS[c.driver], decryptJson(c.config_e, channelContext(c.id))) : {},
    })),
    automations: q.all('SELECT * FROM automations WHERE user_id = ? ORDER BY created_at', userId).map((a) => {
      const { secret, ...c } = decryptJson(a.config_e, automationContext(a.id));
      return { id: a.id, label: a.label, events: jsonParse(a.events, []), delayHours: a.delay_hours, enabled: !!a.enabled, ranAt: a.ran_at, result: a.result, secret, ...c };
    }),
    tokens: q.all('SELECT id, label, scopes, used_at usedAt, created_at createdAt FROM tokens WHERE user_id = ? ORDER BY created_at', userId).map((t) => ({ ...t, scopes: jsonParse(t.scopes, []) })),
  };
}

// ---------------------------------------------------------------- canaux
export function createChannel(userId, b) {
  const d = Object.hasOwn(DRIVERS, b.driver) && !getSetting('drivers').includes(b.driver) ? DRIVERS[b.driver] : null;
  if (!d) throw new HttpError(400, 'Ce type de canal n’est pas proposé ici.');
  const n = q.one('SELECT COUNT(*) n FROM channels WHERE user_id = ?', userId).n;
  if (n >= 20) throw new HttpError(409, 'Tu as déjà 20 canaux.');
  const id = crypto.randomUUID();
  const cfg = checkConfig(d, b.config);
  q.run('INSERT INTO channels (id, user_id, driver, label, config_e, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, userId, d.id, oneLine(b.label, 60) || d.name, encryptJson(cfg, channelContext(id)), n, Date.now());
  return id;
}

export function updateChannel(userId, rawId, b) {
  const c = channelOf(userId, rawId);
  const d = DRIVERS[c.driver];
  if (!d) throw new HttpError(409, 'Ce type de canal n’existe plus : supprime-le.');
  const cfg = b.config ? checkConfig(d, b.config, decryptJson(c.config_e, channelContext(c.id))) : null;
  q.run('UPDATE channels SET label = ?, enabled = ?, config_e = ?, error = CASE WHEN ? THEN NULL ELSE error END WHERE id = ?', oneLine(b.label ?? c.label, 60) || d.name, b.enabled ?? !!c.enabled, cfg ? encryptJson(cfg, channelContext(c.id)) : c.config_e, !!cfg, c.id);
}

/** Le premier canal d'e-mail qui répond sert à joindre les proches : l'ordre compte. */
export function moveChannelFirst(userId, rawId) {
  const c = channelOf(userId, rawId);
  q.run('UPDATE channels SET position = position + 1 WHERE user_id = ?', userId);
  q.run('UPDATE channels SET position = 0 WHERE id = ?', c.id);
}

export async function testChannel(user, rawId) {
  const c = channelOf(user.id, rawId);
  if (!DRIVERS[c.driver]) throw new HttpError(409, 'Ce type de canal n’existe plus.');
  await sendVia(c, { ...trialMessage({ name: user.name }), to: kindOf(c) === 'email' ? user.email : '' });
}

export function deleteChannel(userId, rawId) {
  q.run('DELETE FROM channels WHERE id = ?', channelOf(userId, rawId).id);
}

// ---------------------------------------------------------------- automatisations
async function automationFields(b, previous) {
  const events = (Array.isArray(b.events) ? b.events : []).filter((e) => Object.hasOwn(EVENTS, e));
  if (!events.length) throw new HttpError(400, 'Choisis au moins un événement.');
  const method = ['POST', 'PUT', 'PATCH', 'GET', 'DELETE'].includes(b.method) ? b.method : 'POST';
  const url = (await assertPublicUrl(oneLine(b.url, 2000))).href;
  const headers = (Array.isArray(b.headers) ? b.headers : []).slice(0, 20).map(([k, v]) => [oneLine(k, 100), oneLine(v, 2000)]).filter(([k]) => k);
  for (const [k, v] of headers) {
    if (!/^[A-Za-z0-9-]+$/.test(k) || /^(host|content-length|transfer-encoding|connection)$/i.test(k)) throw new HttpError(400, `L’en-tête « ${k} » n’est pas accepté.`);
    if (!/^[\x20-\x7e]*$/.test(v)) throw new HttpError(400, `L’en-tête « ${k} » contient des caractères non acceptés.`);
  }
  return {
    label: oneLine(b.label, 60) || new URL(url).hostname, events, delay: needInt(b.delayHours ?? 0, 0, 24 * 365, 'Délai en heures'),
    config: { url, method, headers, body: cleanText(b.body, 10_000), secret: previous?.secret || `whsec_${randomToken(24)}` },
  };
}

export async function createAutomation(userId, b) {
  const f = await automationFields(b);
  if (q.one('SELECT COUNT(*) n FROM automations WHERE user_id = ?', userId).n >= 50) throw new HttpError(409, 'Tu as déjà 50 automatisations.');
  const id = crypto.randomUUID();
  q.run('INSERT INTO automations (id, user_id, label, events, delay_hours, config_e, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, userId, f.label, JSON.stringify(f.events), f.delay, encryptJson(f.config, automationContext(id)), Date.now());
  return id;
}

export async function updateAutomation(userId, rawId, b) {
  const a = automationOf(userId, rawId);
  if (typeof b.enabled === 'boolean' && !b.url) q.run('UPDATE automations SET enabled = ? WHERE id = ?', b.enabled, a.id);
  else {
    const f = await automationFields(b, decryptJson(a.config_e, automationContext(a.id)));
    q.run('UPDATE automations SET label = ?, events = ?, delay_hours = ?, config_e = ? WHERE id = ?', f.label, JSON.stringify(f.events), f.delay, encryptJson(f.config, automationContext(a.id)), a.id);
  }
}

export async function testAutomation(user, rawId) {
  const a = automationOf(user.id, rawId);
  const event = jsonParse(a.events, [])[0];
  return runAutomation(a, { id: crypto.randomUUID(), event, at: new Date().toISOString(), user: user.name, detail: 'Essai', data: { essai: true } });
}

export function deleteAutomation(userId, rawId) {
  q.run('DELETE FROM automations WHERE id = ?', automationOf(userId, rawId).id);
}

// ---------------------------------------------------------------- jetons
export function createToken(userId, b) {
  const scopes = (Array.isArray(b.scopes) ? b.scopes : []).filter((s) => Object.hasOwn(SCOPES, s));
  if (!scopes.length) throw new HttpError(400, 'Choisis au moins une autorisation.');
  if (q.one('SELECT COUNT(*) n FROM tokens WHERE user_id = ?', userId).n >= 30) throw new HttpError(409, 'Tu as déjà 30 jetons.');
  const token = `icod_${randomToken(32)}`;
  q.run('INSERT INTO tokens (id, user_id, label, hash, scopes, created_at) VALUES (?, ?, ?, ?, ?, ?)', crypto.randomUUID(), userId, oneLine(b.label, 60) || 'Sans nom', sha256(token), JSON.stringify(scopes), Date.now());
  return token;
}

export function deleteToken(userId, rawId) {
  q.run('DELETE FROM tokens WHERE id = ?', tokenOf(userId, rawId).id);
}
