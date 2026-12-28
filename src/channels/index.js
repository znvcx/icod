/**
 * Registre des canaux d'envoi. Pour en ajouter un : un fichier ici, une ligne dans DRIVERS.
 * Le formulaire de l'application se construit tout seul d'après `fields`.
 *
 * kind : 'email' et 'phone' joignent aussi les proches ; 'self' ne joint que le titulaire du compte.
 * send(config, message) lève une erreur lisible si l'envoi échoue.
 * message : { to, subject, text, html, short, link, urgent, attachments: [{ name, type, data }] }
 */
import { validateHeaderValue } from 'node:http';
import { config } from '../config.js';
import { HttpError, cleanText, EMAIL } from '../lib/util.js';
import mailgun from './mailgun.js';
import resend from './resend.js';
import brevo from './brevo.js';
import smtp from './smtp.js';
import twilio from './twilio.js';
import ntfy from './ntfy.js';
import telegram from './telegram.js';
import chat from './chat.js';
import webhook from './webhook.js';

/** Messages retenus au lieu d'être envoyés (tests et démonstration). */
export const outbox = [];
const trial = {
  id: 'essai', name: 'Essai', kind: 'email', about: 'Garde les messages en mémoire. Démonstration seulement.',
  fields: [{ key: 'broken', label: 'Simuler une panne', type: 'text' }],
  async send(c, m) {
    if (c.broken) throw new HttpError(502, 'Panne simulée.');
    outbox.push(m);
  },
};

export const DRIVERS = Object.fromEntries([mailgun, resend, brevo, smtp, twilio, ntfy, telegram, chat, webhook].map((d) => [d.id, d]));
export function initChannels() {
  if (config?.demo) DRIVERS.essai = trial;
  else delete DRIVERS.essai;
}
export const describeDrivers = () => Object.values(DRIVERS).map(({ send, ...d }) => d);

/** Ce qui désigne le serveur : l'origine d'une adresse web, sinon le nom saisi. */
const serverOf = (f, v) => (f.type === 'url' ? new URL(v).origin : v.toLowerCase());

/** Valide la configuration saisie. Un secret laissé vide garde l'ancien, tant que le serveur reste le même. */
export function checkConfig(driver, input = {}, previous = {}) {
  const out = {};
  for (const f of driver.fields) {
    let v = cleanText(input[f.key], 1000);
    if (f.type === 'secret' && !v) v = previous[f.key] || '';
    if (f.type === 'select' && !Object.hasOwn(f.options, v)) v = Object.keys(f.options)[0];
    if (f.required && !v) throw new HttpError(400, `${f.label} : ce champ est nécessaire.`);
    if (v && /[\r\n]/.test(v)) throw new HttpError(400, `${f.label} : une seule ligne.`);
    if (v && f.type === 'email' && !EMAIL.test(v)) throw new HttpError(400, `${f.label} : adresse invalide.`);
    if (v && (f.type === 'url' || f.url)) {
      let u;
      try { u = new URL(v); } catch {}
      if (!u || !['http:', 'https:'].includes(u.protocol)) throw new HttpError(400, `${f.label} : adresse web invalide.`);
    }
    if (v && f.header) {
      try { validateHeaderValue('authorization', v); }
      catch { throw new HttpError(400, `${f.label} : caractères non acceptés.`); }
    }
    if (v && f.pattern && !new RegExp(f.pattern).test(v)) throw new HttpError(400, `${f.label} : format inattendu.`);
    out[f.key] = v;
  }
  // Un secret gardé ne part jamais vers un autre serveur que celui pour lequel il a été saisi.
  // Une adresse secrète n'est jamais comparée à l'ancienne : la réponse aiderait à la deviner.
  const moved = driver.fields.some((f) => f.target && previous[f.key] && (f.type === 'secret'
    ? cleanText(input[f.key], 1000)
    : serverOf(f, out[f.key]) !== serverOf(f, previous[f.key])));
  const kept = moved && driver.fields.find((f) => f.type === 'secret' && previous[f.key] && !cleanText(input[f.key], 1000));
  if (kept) throw new HttpError(400, `${kept.label} : nouvelle adresse, saisis ce champ à nouveau.${kept.required ? '' : ' S’il n’en faut plus, supprime puis recrée.'}`);
  return out;
}
/** Ce que l'écran peut montrer : jamais un secret, seulement s'il est renseigné. */
export const visibleConfig = (driver, cfg) => Object.fromEntries(driver.fields.map((f) => [f.key, f.type === 'secret' ? !!cfg[f.key] : cfg[f.key]]));
