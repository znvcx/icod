// Journal et automatisations : chaque événement du déroulé peut appeler une API extérieure.
import crypto from 'node:crypto';
import { q } from '../db/index.js';
import { decryptJson } from '../lib/crypto.js';
import { safeRequest } from '../lib/net.js';
import { HttpError, jsonParse } from '../lib/util.js';
import { enqueue, onJob } from './deliver.js';

/** Événements proposés aux automatisations. release : annulé si la personne donne signe de vie entre-temps. */
export const EVENTS = {
  checkin: { label: 'Signe de vie reçu' },
  reminder: { label: 'Rappel envoyé' },
  alert: { label: 'Personnes de confiance consultées' },
  released: { label: 'Déclenchement', release: true },
  envelope: { label: 'Enveloppe transmise', release: true },
  opened: { label: 'Enveloppe ouverte par un proche' },
  returned: { label: 'Fausse alerte (retour après déclenchement)' },
  paused: { label: 'Veille en pause' },
  resumed: { label: 'Veille reprise' },
  duress: { label: 'Code de détresse utilisé' },
};
const OTHER = {
  started: 'Veille démarrée', stopped: 'Veille arrêtée', veto: 'Un proche a donné de tes nouvelles', confirmed: 'Un proche a confirmé l’absence de nouvelles',
  delivery_failed: 'Envoi abandonné', reminder_failed: 'Rappel impossible à envoyer', automation_failed: 'Automatisation en échec', login: 'Connexion', security: 'Sécurité', shared: 'Un proche a partagé son fragment', tested: 'Un proche a vérifié son code',
  exported: 'Dossier remis à tes proches', export_failed: 'Transmission en échec', link_failed: 'Transmission à réparer',
};
export const eventLabel = (e) => EVENTS[e]?.label || OTHER[e] || e;

export function journal(userId, event, detail = '') {
  q.run('INSERT INTO journal (user_id, at, event, detail) VALUES (?, ?, ?, ?)', userId, Date.now(), event, detail);
  q.run('DELETE FROM journal WHERE user_id = ? AND id <= (SELECT id FROM journal WHERE user_id = ? ORDER BY id DESC LIMIT 1 OFFSET 1000)', userId, userId);
}

/** Inscrit l'événement au journal et met en file les automatisations qui l'attendent. */
export function emit(user, event, detail = '', data = {}, { quiet = false } = {}) {
  if (!quiet) journal(user.id, event, detail);
  if (!EVENTS[event]) return;
  const at = Date.now();
  for (const a of q.all('SELECT id, events, delay_hours FROM automations WHERE user_id = ? AND enabled = 1', user.id)) {
    if (!jsonParse(a.events, []).includes(event)) continue;
    const id = crypto.randomUUID();
    enqueue(user.id, 'automation', { id: a.id, event: { id, event, at: new Date(at).toISOString(), user: user.name, detail, data } }, { at: at + a.delay_hours * 3_600_000, dedupe: `auto:${id}`, release: !!EVENTS[event].release });
  }
}

export const automationContext = (id) => `automation/${id}`;
const flat = (e) => ({ id: e.id, evenement: e.event, event: e.event, libelle: eventLabel(e.event), date: e.at, nom: e.user, detail: e.detail, ...e.data });

/** Remplit {{variables}} ; dans du JSON, la valeur est échappée pour ne pas casser le document. */
export function fillTemplate(template, event, json) {
  const vars = flat(event);
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, k) => (Object.hasOwn(vars, k) ? (json ? JSON.stringify(String(vars[k] ?? '')).slice(1, -1) : String(vars[k] ?? '')) : all));
}

export async function runAutomation(a, event) {
  const c = decryptJson(a.config_e, automationContext(a.id));
  const headers = Object.fromEntries(c.headers || []);
  const type = Object.keys(headers).find((h) => h.toLowerCase() === 'content-type');
  const isJson = !type || /json/i.test(headers[type]);
  let body;
  if (!['GET', 'DELETE'].includes(c.method)) {
    body = c.body ? fillTemplate(c.body, event, isJson) : JSON.stringify(event);
    if (!type) headers['content-type'] = 'application/json';
  }
  const t = Math.floor(Date.now() / 1000);
  headers['x-icod-event'] = event.event;
  headers['x-icod-delivery'] = event.id;
  headers['x-icod-signature'] = `t=${t},v1=${crypto.createHmac('sha256', c.secret).update(`${t}.${body ?? ''}`).digest('hex')}`;
  const note = (text) => event.event !== 'duress' && q.run('UPDATE automations SET ran_at = ?, result = ? WHERE id = ?', Date.now(), text, a.id);
  let result;
  try {
    const res = await safeRequest(c.url, { method: c.method, headers, body, timeout: 20_000, maxBytes: 256 * 1024 });
    result = `Réponse ${res.status}`;
    if (!res.ok) throw new HttpError(502, `L’adresse a répondu ${res.status}.`);
  } catch (err) {
    const why = err instanceof HttpError ? err.message : `Pas de réponse (${err.name === 'TimeoutError' ? 'délai dépassé' : err.code || err.message}).`;
    note(why);
    throw new HttpError(502, why);
  }
  note(result);
  return result;
}
export function registerAutomationJob() {
  onJob(
    'automation',
    12,
    async ({ id, event }) => {
      const a = q.one('SELECT * FROM automations WHERE id = ? AND enabled = 1', id);
      if (a) await runAutomation(a, event);
    },
    (p, user, why) => p?.event?.event !== 'duress' && journal(user.id, 'automation_failed', why)
  );
}
