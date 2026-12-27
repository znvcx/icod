// Réglages de l'instance : un schéma typé unique, dont le panneau d'administration tire ses champs.
// Seuls les écarts aux valeurs par défaut sont enregistrés. Ajouter un réglage = une ligne ici.
import { config } from '../config.js';
import { q, tx } from '../db/index.js';
import { HttpError, jsonParse, cleanText } from '../lib/util.js';

export const GROUPS = [
  ['identity', 'Identité', 'Ce que voient les membres et leurs proches.'],
  ['access', 'Accès', 'Qui peut créer un compte, et pour combien de temps on reste connecté.'],
  ['watch', 'Veille', 'Limites et valeurs proposées à un nouveau membre. Chacun règle ensuite son propre déroulé.'],
  ['limits', 'Quotas', 'Ce que chaque membre peut stocker.'],
  ['network', 'Réseau', 'Adresses publiques, réseau local et surveillance du serveur.'],
];
const S = (group, type, def, label, help = '', extra = {}) => ({ group, type, def, label, help, ...extra });
export const SCHEMA = {
  instanceName: S('identity', 'text', 'ICOD', 'Nom de l’instance', '', { max: 40, required: true, public: true }),
  announcement: S('identity', 'textarea', '', 'Annonce', 'Affichée en haut de l’application. Vide : rien.', { max: 300, public: true }),
  publicUrl: S('identity', 'url', '', 'Adresse publique', 'Utilisée dans les liens des messages. Exemple : https://veille.exemple.org', { max: 200 }),
  registration: S('access', 'select', 'open', 'Inscriptions', '', { options: { open: 'Ouvertes à tous', code: 'Avec un code d’invitation', closed: 'Fermées' }, public: true }),
  registrationCode: S('access', 'text', '', 'Code d’invitation', 'Demandé si les inscriptions passent par un code.', { max: 80 }),
  sessionDays: S('access', 'number', 30, 'Durée d’une session (jours)', '', { min: 1, max: 365 }),
  minEveryHours: S('watch', 'number', 12, 'Rythme le plus court (heures)', 'Un membre ne peut pas demander un signe de vie plus souvent.', { min: 1, max: 720 }),
  defaultEveryDays: S('watch', 'number', 7, 'Rythme proposé (jours)', '', { min: 1, max: 365 }),
  defaultReminders: S('watch', 'number', 3, 'Rappels proposés', '', { min: 1, max: 10 }),
  defaultReminderHours: S('watch', 'number', 24, 'Délai proposé entre deux rappels (heures)', '', { min: 1, max: 720 }),
  drivers: S('watch', 'multi', [], 'Canaux retirés du choix', 'Les canaux déjà configurés continuent de fonctionner.', { dynamic: 'drivers' }),
  fallbackChannel: S('watch', 'select', '', 'Canal de secours', 'Un de tes canaux d’e-mail, utilisé pour les messages essentiels d’un membre quand tous les siens échouent.', { dynamic: 'channels' }),
  maxContacts: S('limits', 'number', 30, 'Proches par membre', '', { min: 1, max: 500 }),
  maxEnvelopes: S('limits', 'number', 50, 'Enveloppes par membre', '', { min: 1, max: 1000 }),
  maxFileMb: S('limits', 'number', 15, 'Taille d’une pièce jointe (Mo)', '', { min: 1, max: 100, public: true }),
  maxStorageMb: S('limits', 'number', 200, 'Stockage par membre (Mo)', '', { min: 1, max: 100_000 }),
  maxExportMb: S('limits', 'number', 300, 'Taille d’un export relié (Mo)', 'Export demandé à une application reliée, au déclenchement ou pour un essai.', { min: 1, max: 2000 }),
  allowPrivateUrls: S('network', 'bool', false, 'Autoriser le réseau local', 'Pour joindre Home Assistant, n8n ou ntfy sur ton réseau. À n’activer que si tu connais tous les membres.'),
  trustedHosts: S('network', 'text', '', 'Sites locaux de confiance', 'Pour un site hébergé sur la même machine qu’ICOD ou sur ton réseau, sans ouvrir tout le réseau local. Noms séparés par des virgules. Exemple : tribumanager.com, maison.local:8123', { max: 1000 }),
  heartbeatUrl: S('network', 'url', '', 'Adresse de surveillance', 'Appelée toutes les cinq minutes tant que la veille tourne (Healthchecks.io, Uptime Kuma). Tu seras prévenu si le serveur s’arrête.', { max: 500 }),
};

const defaultOf = (key) => {
  if (key === 'publicUrl') return config.publicUrl;
  if (key === 'registration') return config.openRegistration ? 'open' : 'closed';
  return SCHEMA[key]?.def;
};

let cache = null;
function loadCache() {
  if (!cache) cache = new Map(q.all('SELECT key, value FROM settings').map((r) => [r.key, jsonParse(r.value)]));
  return cache;
}
export const getSetting = (key) => {
  const store = loadCache();
  return store.has(key) ? store.get(key) : defaultOf(key);
};

function check(key, v) {
  const s = SCHEMA[key];
  const bad = (why) => new HttpError(400, `${s.label} : ${why}`);
  if (s.type === 'bool') return v === true;
  if (s.type === 'number') {
    const n = Number(v);
    if (!Number.isInteger(n) || n < s.min || n > s.max) throw bad(`choisis un nombre entre ${s.min} et ${s.max}.`);
    return n;
  }
  if (s.type === 'multi') return Array.isArray(v) ? v.map((x) => cleanText(x, 40)).slice(0, 50) : [];
  const text = cleanText(v, s.max || 200);
  if (s.required && !text) throw bad('ce champ est nécessaire.');
  if (s.type === 'select' && s.options && !Object.hasOwn(s.options, text)) throw bad('ce choix n’existe pas.');
  if (s.type === 'url' && text) {
    if (!/^https?:$/.test(URL.canParse(text) ? new URL(text).protocol : '')) throw bad('l’adresse doit commencer par https://');
    return text.replace(/\/+$/, '');
  }
  return text;
}

// Une valeur égale au défaut n'est pas gardée : elle suivra PUBLIC_URL si l'adresse de l'application change.
const isDefault = (k, v) => JSON.stringify(v) === JSON.stringify(defaultOf(k));

export function setSettings(values) {
  const next = Object.entries(values).filter(([k]) => Object.hasOwn(SCHEMA, k)).map(([k, v]) => [k, check(k, v)]);
  const after = Object.fromEntries(next);
  if ((after.registration ?? getSetting('registration')) === 'code' && !(after.registrationCode ?? getSetting('registrationCode'))) throw new HttpError(400, 'Choisis un code d’invitation, ou change le mode d’inscription.');
  tx(() => {
    for (const [k, v] of next)
      if (isDefault(k, v)) q.run('DELETE FROM settings WHERE key = ?', k);
      else q.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v));
  });
  const store = loadCache();
  for (const [k, v] of next) isDefault(k, v) ? store.delete(k) : store.set(k, v);
}

/** Valeur interne de l'application (hors schéma), gardée dans la même table. */
export const setState = (key, value) => {
  q.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
  loadCache().set(key, value);
};
export const publicSettings = () => Object.fromEntries(Object.entries(SCHEMA).filter(([, s]) => s.public).map(([k]) => [k, getSetting(k)]));
