/**
 * Le déroulé, du signe de vie à l'ouverture des enveloppes.
 *
 *   signe de vie → échéance → rappels → sursis → personnes de confiance → déclenchement → enveloppes différées
 *
 * Règles à ne pas casser :
 * - rien ne se déclenche sans que chaque rappel soit réellement parti, l'un après l'autre. Un serveur éteint
 *   trois semaines reprend au premier rappel, il ne « rattrape » rien ;
 * - un signe de vie arrête tout, à n'importe quelle étape ;
 * - si l'envoi d'un rappel échoue, il est retenté pendant 72 heures avant de compter.
 */
import { q, tx } from '../db/index.js';
import { randomToken, sha256, decrypt } from '../lib/crypto.js';
import { HttpError, jsonParse, needInt } from '../lib/util.js';
import { setState } from './settings.js';
import { channelsOf, kindOf, enqueue, onJob, runJobs, toOwner, toContact } from './deliver.js';
import { emit, journal } from './events.js';
import { bundleAttachment } from './bundle.js';
import { readyExport, runExports, scheduleExports, withdrawExports } from './exports.js';
import * as msg from './messages.js';
import { H, defaults, configOf, checkProtocol, atHour, nextDue, protocolOf, guardiansOf, timeline, phaseOf } from './protocol-config.js';

export { defaults, configOf, checkProtocol, atHour, nextDue, protocolOf, timeline, phaseOf };

const FAIL_LIMIT = 72 * H;
const RETRY = 15 * 60_000;
const contactLink = (c) => msg.appLink(`p/${decrypt(c.token_e, `contact/${c.id}`)}`);

// ---------------------------------------------------------------- actions de la personne

export function readiness(userId) {
  const channels = channelsOf(userId);
  return {
    channel: channels.length > 0,
    reach: channels.some((c) => kindOf(c) !== 'self'),
    contact: !!q.one('SELECT 1 FROM contacts WHERE user_id = ?', userId),
    envelope: !!q.one('SELECT 1 FROM recipients r JOIN envelopes e ON e.id = r.envelope_id WHERE e.user_id = ?', userId),
    tuned: protocolOf(userId).config !== '{}',
  };
}
const restart = (userId, c, now) => {
  retryAt.delete(userId);
  q.run("UPDATE protocols SET status = 'active', last_checkin = ?, next_due = ?, sent = '[]', fail_since = NULL, alert_at = NULL, released_at = NULL, paused_until = NULL, postponed_until = NULL WHERE user_id = ?", now, nextDue(now, c), userId);
};

export function start(user) {
  const r = readiness(user.id);
  if (!r.channel) throw new HttpError(400, 'Ajoute d’abord un canal : sans lui, aucun rappel ne peut t’atteindre.');
  if (!r.contact) throw new HttpError(400, 'Ajoute d’abord un proche.');
  if (!r.reach) throw new HttpError(400, 'Ajoute un canal d’e-mail ou de SMS : les autres ne peuvent pas joindre tes proches.');
  if (protocolOf(user.id).status !== 'setup') throw new HttpError(409, 'La veille tourne déjà.');
  restart(user.id, configOf(protocolOf(user.id)), Date.now());
  emit(user, 'started');
}
export function stop(user) {
  if (protocolOf(user.id).status === 'released') throw new HttpError(409, 'Donne d’abord signe de vie.');
  tx(() => {
    q.run("UPDATE protocols SET status = 'setup', next_due = NULL, sent = '[]', alert_at = NULL, paused_until = NULL, fail_since = NULL WHERE user_id = ?", user.id);
    q.run('UPDATE contacts SET confirmed_at = NULL WHERE user_id = ?', user.id);
    q.run('DELETE FROM checkin_links WHERE user_id = ?', user.id);
    q.run('DELETE FROM jobs WHERE user_id = ? AND release = 1', user.id);
    retryAt.delete(user.id);
    emit(user, 'stopped');
  });
}

/** Signe de vie : tout s'arrête et le compte repart. source : d'où il vient, pour le journal. */
export function checkin(user, source, { duress = false } = {}) {
  const p = protocolOf(user.id);
  if (p.status === 'setup') throw new HttpError(409, 'La veille n’est pas démarrée.');
  const now = Date.now();
  const c = configOf(p);
  const wasReleased = p.status === 'released';
  tx(() => {
    if (wasReleased) {
      q.run('UPDATE recipients SET share_e = NULL, opened_at = NULL WHERE envelope_id IN (SELECT id FROM envelopes WHERE user_id = ?)', user.id);
      q.run('UPDATE envelopes SET released_at = NULL WHERE user_id = ?', user.id);
      withdrawExports(user);
      if (c.notifyReturn) for (const k of q.all('SELECT id FROM contacts WHERE user_id = ? AND notified_at IS NOT NULL', user.id)) enqueue(user.id, 'contact', { contact: k.id, type: 'falseAlarm' });
      q.run('UPDATE contacts SET notified_at = NULL WHERE user_id = ?', user.id);
    }
    q.run('DELETE FROM jobs WHERE user_id = ? AND release = 1', user.id);
    q.run('UPDATE contacts SET confirmed_at = NULL WHERE user_id = ?', user.id);
    q.run('DELETE FROM checkin_links WHERE user_id = ?', user.id);
    restart(user.id, c, now);
    emit(user, wasReleased ? 'returned' : 'checkin', source);
    if (duress) {
      // Rien au journal : la personne qui regarde l'écran ne doit rien voir.
      emit(user, 'duress', '', {}, { quiet: true });
      const all = q.all('SELECT id, guardian FROM contacts WHERE user_id = ?', user.id);
      const chosen = all.some((k) => k.guardian) ? all.filter((k) => k.guardian) : all;
      for (const k of chosen) enqueue(user.id, 'contact', { contact: k.id, type: 'duress' });
    }
  });
  kick();
}

export function pause(user, days) {
  const p = protocolOf(user.id);
  if (!['active', 'paused'].includes(p.status)) throw new HttpError(409, 'La veille ne tourne pas.');
  const until = Date.now() + needInt(days, 1, 366, 'Durée en jours') * 24 * H;
  tx(() => {
    q.run("UPDATE protocols SET status = 'paused', paused_until = ?, sent = '[]', alert_at = NULL, fail_since = NULL WHERE user_id = ?", until, user.id);
    q.run('UPDATE contacts SET confirmed_at = NULL WHERE user_id = ?', user.id);
    q.run('DELETE FROM checkin_links WHERE user_id = ?', user.id);
    q.run('DELETE FROM jobs WHERE user_id = ? AND release = 1', user.id);
    retryAt.delete(user.id);
    emit(user, 'paused', `Jusqu’au ${msg.when(until, configOf(p).tz)}`);
  });
}
export function resume(user) {
  const p = protocolOf(user.id);
  if (p.status !== 'paused') throw new HttpError(409, 'La veille n’est pas en pause.');
  restart(user.id, configOf(p), Date.now());
  emit(user, 'resumed');
}
/** Avance l'échéance à maintenant : le premier rappel part au prochain passage. */
export function askNow(user) {
  const p = protocolOf(user.id);
  if (p.status !== 'active' || jsonParse(p.sent, []).length) throw new HttpError(409, 'Des rappels sont déjà en cours, ou la veille ne tourne pas.');
  q.run('UPDATE protocols SET next_due = ? WHERE user_id = ?', Date.now(), user.id);
  kick();
}
export function saveProtocol(user, input) {
  const p = protocolOf(user.id);
  if (p.status === 'released') throw new HttpError(409, 'Le déroulé ne se modifie plus après le déclenchement.');
  const c = checkProtocol(input, user.id);
  const waiting = p.status === 'active' && !jsonParse(p.sent, []).length && !p.alert_at;
  // Comparé à ce qui est enregistré : un champ absent suit les réglages de l'instance, qui ont pu changer depuis.
  const stored = jsonParse(p.config, {});
  const newRhythm = ['tz', 'everyHours', 'hour'].some((k) => c[k] !== stored[k]);
  // En pleine attente, l'échéance suit le nouveau rythme, sans jamais tomber dans le passé
  // ni passer avant le report accordé par une personne de confiance.
  const due = waiting && newRhythm ? Math.max(nextDue(p.last_checkin, c), Date.now() + H, p.postponed_until ?? 0) : p.next_due;
  q.run('UPDATE protocols SET config = ?, next_due = ? WHERE user_id = ?', JSON.stringify(c), due, user.id);
}

// ---------------------------------------------------------------- personnes de confiance

export function guardianVote(user, contact, hasNews) {
  const p = protocolOf(user.id);
  if (!contact.guardian || p.status !== 'active' || !p.alert_at) throw new HttpError(409, 'Aucune réponse n’est attendue pour le moment.');
  const c = configOf(p);
  if (hasNews) {
    const due = atHour(Date.now() + c.postponeDays * 24 * H, c.tz, c.hour);
    tx(() => {
      q.run("UPDATE protocols SET next_due = ?, postponed_until = ?, sent = '[]', alert_at = NULL, fail_since = NULL WHERE user_id = ?", due, due, user.id);
      q.run('UPDATE contacts SET confirmed_at = NULL WHERE user_id = ?', user.id);
      q.run('DELETE FROM jobs WHERE user_id = ? AND release = 1', user.id);
      retryAt.delete(user.id);
      journal(user.id, 'veto', contact.name);
    });
    toOwner(user, msg.vetoed({ name: user.name, contact: contact.name, next: due, tz: c.tz })).catch((err) => console.error('[veille]', err));
    return;
  }
  q.run('UPDATE contacts SET confirmed_at = ? WHERE id = ?', Date.now(), contact.id);
  journal(user.id, 'confirmed', contact.name);
  if (c.guardianQuorum > 0 && q.one('SELECT COUNT(*) n FROM contacts WHERE user_id = ? AND guardian = 1 AND confirmed_at IS NOT NULL', user.id).n >= c.guardianQuorum) release(user);
  kick();
}

// ---------------------------------------------------------------- moteur

async function sendReminder(user, p, c, now) {
  const index = jsonParse(p.sent, []).length;
  const token = randomToken(24);
  q.run('INSERT INTO checkin_links (hash, user_id, created_at) VALUES (?, ?, ?)', sha256(token), user.id, now);
  const total = c.reminders.length;
  const next = now + (index + 1 < total ? c.reminders[index + 1].after : c.graceHours) * H;
  const ok = await toOwner(user, msg.reminder({ name: user.name, index: index + 1, total, next, last: p.last_checkin, link: msg.appLink(`vie/${token}`), tz: c.tz }), c.reminders[index].channels);
  // La personne a pu répondre pendant l'envoi : dans ce cas, plus rien à noter.
  const fresh = protocolOf(user.id);
  if (fresh.status !== 'active' || fresh.next_due !== p.next_due || fresh.sent !== p.sent) return;
  if (!ok && now - (p.fail_since ?? now) < FAIL_LIMIT) {
    if (!p.fail_since) journal(user.id, 'reminder_failed', 'Nouvel essai tous les quarts d’heure.');
    q.run('UPDATE protocols SET fail_since = ? WHERE user_id = ?', p.fail_since ?? now, user.id);
    retryAt.set(user.id, now + RETRY);
    return;
  }
  q.run('UPDATE protocols SET sent = ?, fail_since = NULL WHERE user_id = ?', JSON.stringify([...jsonParse(p.sent, []), now]), user.id);
  emit(user, 'reminder', `${index + 1} sur ${total}${ok ? '' : ' (aucun canal n’a répondu)'}`, { rappel: index + 1, total });
}
const retryAt = new Map();

function release(user) {
  const now = Date.now();
  tx(() => {
    q.run("UPDATE protocols SET status = 'released', released_at = ? WHERE user_id = ?", now, user.id);
    q.run('DELETE FROM checkin_links WHERE user_id = ? AND created_at < ?', user.id, now - 60 * 24 * H);
    emit(user, 'released');
    scheduleExports(user, now);
    for (const k of q.all('SELECT id FROM contacts WHERE user_id = ? AND notify = 1', user.id)) enqueue(user.id, 'contact', { contact: k.id, type: 'release' }, { dedupe: `release:${now}:${k.id}:0`, release: true });
  });
}

/** Rend accessibles les enveloppes dont le délai est écoulé et prévient leurs destinataires, une fois par lot. */
function releaseEnvelopes(user, p, now) {
  const ready = q.all('SELECT * FROM envelopes WHERE user_id = ? AND released_at IS NULL AND ? >= ? + delay_hours * 3600000', user.id, now, p.released_at);
  if (!ready.length) return;
  tx(() => {
    for (const e of ready) {
      q.run('UPDATE envelopes SET released_at = ? WHERE id = ?', now, e.id);
      emit(user, 'envelope', '', { enveloppe: e.id });
      for (const r of q.all('SELECT contact_id FROM recipients WHERE envelope_id = ?', e.id)) enqueue(user.id, 'contact', { contact: r.contact_id, type: 'release' }, { dedupe: `release:${p.released_at}:${r.contact_id}:${e.delay_hours}`, release: true });
    }
  });
}

async function advance(user, now) {
  let p = protocolOf(user.id);
  const c = configOf(p);
  if (p.status === 'paused' && p.paused_until <= now) {
    restart(user.id, c, now);
    emit(user, 'resumed');
    return;
  }
  if (p.status === 'active') {
    const guardians = guardiansOf(user.id);
    const t = timeline(p, c, guardians.length > 0);
    if (t.sent < c.reminders.length) {
      if (now >= t.reminders[t.sent] && now >= (retryAt.get(user.id) || 0)) await sendReminder(user, p, c, now);
    } else if (guardians.length && !p.alert_at) {
      if (now >= t.alert) {
        tx(() => {
          q.run('UPDATE protocols SET alert_at = ? WHERE user_id = ?', now, user.id);
          for (const g of guardians) enqueue(user.id, 'contact', { contact: g.id, type: 'alert' }, { release: true });
          emit(user, 'alert', guardians.map((g) => g.name).join(', '));
        });
      }
    } else if (now >= t.release) release(user);
    p = protocolOf(user.id);
  }
  // Le déclenchement vient peut-être d'avoir lieu, une milliseconde après `now` : les enveloppes immédiates partent avec lui.
  if (p.status === 'released') releaseEnvelopes(user, p, Math.max(now, p.released_at));
}

export function registerContactJob() {
  onJob(
    'contact',
    200, // environ sept semaines d'essais
    async ({ contact: id, type, export: exportId }, user) => {
      const k = q.one('SELECT * FROM contacts WHERE id = ? AND user_id = ?', id, user.id);
      if (!k) return;
      const p = protocolOf(user.id);
      const c = configOf(p);
      const base = { contact: k.name, name: user.name, tz: c.tz, link: contactLink(k) };
      if (type === 'alert') {
        if (!p.alert_at || p.status !== 'active') return;
        return toContact(user.id, k, msg.guardianAlert({ ...base, until: p.alert_at + c.guardianHours * H }));
      }
      if (type === 'release' || type === 'exported') {
        if (p.status !== 'released') return;
        await toContact(user.id, k, type === 'release' ? releaseMessage(user, k, c, base.link) : exportMessage(base, readyExport(id, exportId)));
        // Un signe de vie arrivé pendant l'envoi : ce proche doit aussi recevoir la fausse alerte.
        if (protocolOf(user.id).status === 'released') q.run('UPDATE contacts SET notified_at = ? WHERE id = ?', Date.now(), id);
        else if (c.notifyReturn) enqueue(user.id, 'contact', { contact: id, type: 'falseAlarm' });
        return;
      }
      return toContact(user.id, k, { ...msg[type]({ ...base, guardian: k.guardian }), quiet: type === 'duress' });
    },
    (p, user, why) => p?.type !== 'duress' && journal(user.id, 'delivery_failed', `${q.one('SELECT name FROM contacts WHERE id = ?', p?.contact ?? '')?.name || 'Proche'} : ${why}`)
  );
}
const exportMessage = (base, { label, copies }) => msg.exported({ ...base, label, copies });
const releaseMessage = (user, k, c, link, rehearsal = false) => {
  const where = rehearsal ? '' : ' AND e.released_at IS NOT NULL';
  const count = q.one(`SELECT COUNT(*) n FROM recipients r JOIN envelopes e ON e.id = r.envelope_id WHERE r.contact_id = ?${where}`, k.id).n;
  return msg.release({ contact: k.name, name: user.name, cover: c.cover, subject: c.coverSubject, count, link, attachments: count && c.attachBackup ? [bundleAttachment(user, k, { all: rehearsal })] : [] });
};

/** Répétition générale : ce que chaque proche recevrait, envoyé au titulaire seulement. */
export async function rehearse(user) {
  const c = configOf(protocolOf(user.id));
  const contacts = q.all('SELECT * FROM contacts WHERE user_id = ?', user.id);
  if (!contacts.length) throw new HttpError(400, 'Ajoute d’abord un proche.');
  const mail = channelsOf(user.id).filter((x) => kindOf(x) === 'email').map((x) => x.id);
  if (!mail.length) throw new HttpError(400, 'La répétition demande un canal d’e-mail.');
  let sent = 0;
  for (const k of contacts) {
    const m = releaseMessage(user, k, c, msg.appLink(''), true);
    sent += (await toOwner(user, { ...m, urgent: false, subject: `[Répétition, pour ${k.name}] ${m.subject}` }, mail)) ? 1 : 0;
  }
  if (!sent) throw new HttpError(502, 'Aucun message n’est parti. Teste ton canal d’e-mail.');
  return sent;
}
export const inviteContact = (user, k) => toContact(user.id, k, msg.invite({ contact: k.name, name: user.name, guardian: k.guardian, link: contactLink(k) }));

const DUE_ENVELOPE = 'EXISTS (SELECT 1 FROM envelopes e WHERE e.user_id = u.id AND e.released_at IS NULL AND MAX(?, p.released_at) >= p.released_at + e.delay_hours * 3600000)';

let ticking = null;
/** Un passage de la veille. Un seul à la fois : deux passages simultanés enverraient deux rappels. */
export const tick = () => (ticking ??= pass().finally(() => (ticking = null)));
async function pass() {
  const run = async (users) => {
    for (const user of users) {
      try {
        await advance(user, Date.now());
      } catch (err) {
        console.error('[veille] compte', user.id, err);
      }
    }
  };
  const now = Date.now();
  const users = q.all(
    `SELECT u.* FROM users u JOIN protocols p ON p.user_id = u.id
     WHERE u.disabled = 0 AND (
       (p.status = 'active' AND (p.next_due <= ? OR p.sent <> '[]' OR p.alert_at IS NOT NULL))
       OR (p.status = 'paused' AND p.paused_until <= ?)
       OR (p.status = 'released' AND ${DUE_ENVELOPE})
     )`,
    now, now, now
  );
  await run(users);
  // Une enveloppe différée a pu arriver à échéance pendant l'envoi d'un rappel à un autre compte.
  const later = Date.now();
  if (users.length && later > now) {
    await run(q.all(
      `SELECT u.* FROM users u JOIN protocols p ON p.user_id = u.id
       WHERE u.disabled = 0 AND p.status = 'released' AND ${DUE_ENVELOPE}`,
      later
    ));
  }
  await runJobs();
  // Des transferts longs : ils avancent à côté, sans retenir le prochain rappel.
  const transfers = runExports().catch((err) => console.error('[export]', err));
  if (manual) await transfers;
  setState('state.lastTick', Date.now());
}
let manual = false;
/** Demande un passage sans attendre la minute suivante. */
export const kick = () => {
  if (!manual) setTimeout(() => tick().catch((err) => console.error('[veille]', err)), 50).unref();
};
export const setManual = (v) => (manual = v);
