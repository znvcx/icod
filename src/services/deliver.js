// Envoi des messages et file d'attente. Un message destiné à un proche ne se perd pas : il est retenté pendant des semaines.
import crypto from 'node:crypto';
import { q } from '../db/index.js';
import { DRIVERS } from '../channels/index.js';
import { decryptJson, encryptJson } from '../lib/crypto.js';
import { HttpError } from '../lib/util.js';
import { getSetting } from './settings.js';

export const channelContext = (id) => `channel/${id}`;
export const channelsOf = (userId) => q.all('SELECT * FROM channels WHERE user_id = ? AND enabled = 1 ORDER BY position, created_at', userId).filter((c) => DRIVERS[c.driver]);
export const kindOf = (channel) => DRIVERS[channel.driver]?.kind;

export async function sendVia(channel, message) {
  try {
    await DRIVERS[channel.driver].send(decryptJson(channel.config_e, channelContext(channel.id)), { attachments: [], ...message });
    // Une alerte de détresse ne laisse aucune trace à l'écran, pas même l'heure du dernier envoi.
    if (!message.quiet) q.run('UPDATE channels SET ok_at = ?, error = NULL WHERE id = ?', Date.now(), channel.id);
  } catch (err) {
    const text = err instanceof HttpError ? err.message : `Erreur inattendue (${err.code || err.name}).`;
    if (!(err instanceof HttpError)) console.error('[envoi]', channel.driver, channel.id, err);
    if (!message.quiet) q.run('UPDATE channels SET error = ? WHERE id = ?', text, channel.id);
    throw err instanceof HttpError ? err : new HttpError(502, text);
  }
}
const fallback = () => q.one('SELECT * FROM channels WHERE id = ? AND enabled = 1', getSetting('fallbackChannel') || '');

/** Écrit au titulaire par tous les canaux demandés à la fois. Renvoie le nombre d'envois réussis. */
export async function toOwner(user, message, only = []) {
  const all = channelsOf(user.id);
  const chosen = all.filter((c) => only.includes(c.id));
  const targets = chosen.length ? chosen : all;
  const send = (c) => sendVia(c, { ...message, to: kindOf(c) === 'email' ? user.email : '' });
  let ok = (await Promise.allSettled(targets.map(send))).filter((r) => r.status === 'fulfilled').length;
  // Les canaux choisis sont tous en panne : les autres prennent le relais, puis celui de l'instance.
  for (const c of [...all.filter((x) => !targets.includes(x)), fallback()].filter(Boolean)) {
    if (ok) break;
    ok += await send(c).then(() => 1, () => 0);
  }
  return ok;
}

/** Écrit à un proche : le premier canal d'e-mail qui marche, plus un SMS si son numéro est connu. */
export async function toContact(userId, contact, message) {
  const all = channelsOf(userId);
  let last = new HttpError(400, 'Aucun canal ne permet de joindre ce proche.');
  let ok = false;
  const mail = contact.email ? [...all.filter((c) => kindOf(c) === 'email'), fallback()].filter(Boolean) : [];
  for (const c of mail) {
    try {
      await sendVia(c, { ...message, to: contact.email });
      ok = true;
      break;
    } catch (err) {
      last = err;
    }
  }
  for (const c of contact.phone ? all.filter((x) => kindOf(x) === 'phone') : []) {
    try {
      await sendVia(c, { ...message, to: contact.phone });
      ok = true;
      break;
    } catch (err) {
      last = err;
    }
  }
  if (!ok) throw last;
}

// ---------------------------------------------------------------- file d'attente

const HANDLERS = {};
/** handler(payload, user) ; max : nombre d'essais avant abandon. */
export const onJob = (kind, max, handler, failed) => (HANDLERS[kind] = { max, handler, failed });

export function enqueue(userId, kind, payload, { at = Date.now(), dedupe = crypto.randomUUID(), release = false } = {}) {
  q.run('INSERT OR IGNORE INTO jobs (user_id, kind, dedupe, payload_e, release, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', userId, kind, dedupe, encryptJson(payload, `job/${dedupe}`), release, at, Date.now());
}
/** 1 min, 2, 4… puis toutes les six heures. */
export const backoff = (attempts) => Math.min(60_000 * 2 ** (attempts - 1), 6 * 3_600_000);

let running = null;
export const runJobs = (now = Date.now()) => (running ??= drain(now).finally(() => (running = null)));
async function drain(now) {
  for (const { id, dedupe } of q.all('SELECT j.id, j.dedupe FROM jobs j JOIN users u ON u.id = j.user_id WHERE u.disabled = 0 AND j.next_at <= ? ORDER BY j.next_at LIMIT 200', now)) {
    const job = q.one('SELECT * FROM jobs WHERE id = ? AND dedupe = ?', id, dedupe); // peut avoir été annulé entre-temps
    const user = job && q.one('SELECT * FROM users WHERE id = ? AND disabled = 0', job.user_id);
    if (!user) continue;
    const h = HANDLERS[job.kind];
    if (!h) {
      console.error('[file] type de tâche inconnu :', job.kind, id);
      q.run('UPDATE jobs SET attempts = ?, error = ?, next_at = ? WHERE id = ? AND dedupe = ?', job.attempts + 1, `Type de tâche inconnu : ${job.kind}`, now + 6 * 3_600_000, id, dedupe);
      continue;
    }
    let payload;
    try {
      payload = decryptJson(job.payload_e, `job/${job.dedupe}`);
      await h.handler(payload, user);
      q.run('DELETE FROM jobs WHERE id = ? AND dedupe = ?', id, dedupe);
    } catch (err) {
      const attempts = job.attempts + 1;
      const why = err instanceof HttpError ? err.message : 'Erreur inattendue.';
      if (!(err instanceof HttpError)) console.error('[file]', job.kind, id, err);
      if (attempts >= h.max || !payload) {
        if (q.run('DELETE FROM jobs WHERE id = ? AND dedupe = ?', id, dedupe).changes) h.failed?.(payload, user, why);
      } else q.run('UPDATE jobs SET attempts = ?, error = ?, next_at = ? WHERE id = ? AND dedupe = ?', attempts, why, now + backoff(attempts), id, dedupe);
    }
  }
}
