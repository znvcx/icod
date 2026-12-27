// Configuration, validation et calculs de dates/chronologie du déroulé de veille.
import { q } from '../db/index.js';
import { HttpError, jsonParse, needInt, cleanText, oneLine } from '../lib/util.js';
import { getSetting } from './settings.js';
import * as msg from './messages.js';

export const H = 3_600_000;

export const defaults = () => ({
  tz: 'Europe/Zurich',
  everyHours: Math.max(getSetting('defaultEveryDays') * 24, getSetting('minEveryHours')),
  hour: 9,
  reminders: Array.from({ length: getSetting('defaultReminders') }, (_, i) => ({ after: i ? getSetting('defaultReminderHours') : 0, channels: [] })),
  graceHours: 24,
  guardianHours: 48,
  guardianQuorum: 0,
  postponeDays: 7,
  requirePin: false,
  loginCounts: false,
  attachBackup: true,
  notifyReturn: true,
  coverSubject: msg.DEFAULT_SUBJECT,
  cover: msg.DEFAULT_COVER,
});

export const configOf = (p) => ({ ...defaults(), ...jsonParse(p.config, {}) });

export function checkProtocol(input, userId) {
  const c = { ...defaults(), ...input };
  try {
    new Intl.DateTimeFormat('fr', { timeZone: String(c.tz) });
  } catch {
    throw new HttpError(400, 'Ce fuseau horaire n’existe pas.');
  }
  const mine = new Set(q.all('SELECT id FROM channels WHERE user_id = ?', userId).map((r) => r.id));
  if (!Array.isArray(c.reminders) || c.reminders.length < 1 || c.reminders.length > 10) throw new HttpError(400, 'Garde entre 1 et 10 rappels.');
  return {
    tz: String(c.tz),
    everyHours: needInt(c.everyHours, getSetting('minEveryHours'), 24 * 366, 'Rythme en heures'),
    hour: needInt(c.hour, 0, 23, 'Heure'),
    reminders: c.reminders.map((r, i) => ({
      after: needInt(r?.after, i ? 1 : 0, 24 * 60, `Délai du rappel ${i + 1} en heures`),
      channels: (Array.isArray(r?.channels) ? r.channels : []).filter((id) => mine.has(id)),
    })),
    graceHours: needInt(c.graceHours, 1, 24 * 90, 'Sursis en heures'),
    guardianHours: needInt(c.guardianHours, 1, 24 * 90, 'Délai de réponse en heures'),
    guardianQuorum: needInt(c.guardianQuorum, 0, 20, 'Confirmations'),
    postponeDays: needInt(c.postponeDays, 1, 365, 'Report en jours'),
    requirePin: c.requirePin === true,
    loginCounts: c.loginCounts === true,
    attachBackup: c.attachBackup === true,
    notifyReturn: c.notifyReturn === true,
    coverSubject: oneLine(c.coverSubject, 150) || msg.DEFAULT_SUBJECT,
    cover: cleanText(c.cover, 3000) || msg.DEFAULT_COVER,
  };
}

/** Ramène un instant à l'heure voulue, le même jour, dans le fuseau de la personne (changement d'heure compris). */
export function atHour(ms, tz, hour) {
  const read = (t) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }).formatToParts(t).map((p) => [p.type, Number(p.value)]));
  const a = read(ms);
  const t = ms - (ms % 1000) + (hour - a.hour) * H - a.minute * 60_000 - a.second * 1000;
  const drift = read(t).hour - hour;
  return Math.abs(drift) === 1 ? t - drift * H : t;
}

export const nextDue = (from, c) => (c.everyHours < 24 ? from + c.everyHours * H : atHour(from + c.everyHours * H, c.tz, c.hour));
export const protocolOf = (userId) => q.one('SELECT * FROM protocols WHERE user_id = ?', userId);
export const guardiansOf = (userId) => q.all('SELECT * FROM contacts WHERE user_id = ? AND guardian = 1', userId);

/** Instants passés et prévus, dans l'ordre. L'écran en tire la course du soleil, le moteur en tire ses décisions. */
export function timeline(p, c = configOf(p), hasGuardians = guardiansOf(p.user_id).length > 0) {
  const sent = jsonParse(p.sent, []);
  const reminders = [];
  let t = p.next_due;
  c.reminders.forEach((r, i) => {
    t = sent[i] ?? t + r.after * H;
    reminders.push(t);
  });
  const alert = hasGuardians ? (p.alert_at ?? t + c.graceHours * H) : null;
  const release = p.released_at ?? (hasGuardians ? alert + c.guardianHours * H : t + c.graceHours * H);
  return { checkin: p.last_checkin, due: p.next_due, reminders, sent: sent.length, alert, release };
}

export function phaseOf(p) {
  if (p.status !== 'active') return p.status;
  return p.alert_at ? 'alert' : jsonParse(p.sent, []).length || p.next_due <= Date.now() ? 'reminding' : 'waiting';
}
