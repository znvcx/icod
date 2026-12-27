// Le coffre côté navigateur : clé en mémoire, compte déchiffré, enregistrement des enveloppes.
import { api } from './api.js';
import * as c from './crypto.js';
import { keysFromPassword, newSalt } from './kdf.js';

export const state = { about: null, me: null, key: null };
export const unlocked = () => !!state.key;
export function resetState() {
  state.about = null;
  state.me = null;
  state.key = null;
  touched = 0;
}

// ---------------------------------------------------------------- clé gardée sur l'appareil
// La clé est rangée non extractible dans IndexedDB : une page rechargée la retrouve, aucun script ne peut la copier.
const idb = (mode, fn) =>
  new Promise((resolve, reject) => {
    const r = indexedDB.open('icod', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('keys');
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const t = r.result.transaction('keys', mode);
      const q = fn(t.objectStore('keys'));
      t.oncomplete = () => (r.result.close(), resolve(q.result));
      t.onerror = () => (r.result.close(), reject(t.error));
    };
  });
export const lockMinutes = () => Number(localStorage.getItem('icod.lock') ?? 30);
let touched = 0;
async function keep(key) {
  state.key = key;
  touched = Date.now();
  if (lockMinutes()) await idb('readwrite', (s) => s.put({ key, at: touched, for: state.me.user.email }, 'vault')).catch(() => {});
}
async function restore() {
  const saved = await idb('readonly', (s) => s.get('vault')).catch(() => null);
  if (!saved) return;
  if (saved.for !== state.me.user.email || Date.now() - saved.at > lockMinutes() * 60_000) return forget();
  await keep(saved.key);
}
export async function forget() {
  state.key = null;
  for (const e of state.me?.envelopes || []) delete e.data;
  for (const k of state.me?.contacts || []) delete k.code;
  try {
    sessionStorage.removeItem('icod.ai.ideas');
  } catch {
    // rien à faire
  }
  await idb('readwrite', (s) => s.delete('vault')).catch(() => {});
}
/** Repousse le verrouillage à chaque geste ; appelle onLock quand le délai est passé. Retourne une fonction d'arrêt. */
export function watchIdle(onLock) {
  const onActivity = () => {
    if (state.key && Date.now() - touched > 20_000) keep(state.key);
  };
  for (const e of ['pointerdown', 'keydown']) addEventListener(e, onActivity, { passive: true });
  const timer = setInterval(() => {
    if (state.key && lockMinutes() && Date.now() - touched > lockMinutes() * 60_000) forget().then(onLock);
  }, 15_000);
  return () => {
    for (const e of ['pointerdown', 'keydown']) removeEventListener(e, onActivity);
    clearInterval(timer);
  };
}

// ---------------------------------------------------------------- compte
async function vaultKeyFrom(kek, blob, context) {
  try {
    return c.unb64((await c.open(kek, blob, context)).key);
  } catch {
    throw new Error('Mot de passe incorrect.');
  }
}
const wrap = (kek, raw, context) => c.seal(kek, { key: c.b64(raw) }, context);
async function wrapPassword(password, raw) {
  const salt = newSalt();
  const k = await keysFromPassword(password, salt);
  return { salt, auth: k.auth, vault: await wrap(k.kek, raw, 'vault') };
}
async function wrapRecovery(raw) {
  const code = c.newCode();
  const k = await c.recoveryKeys(code);
  return { code, recoveryAuth: k.auth, recovery: await wrap(k.kek, raw, 'vault-recovery') };
}

/** Lit le compte et déchiffre ce qui peut l'être. */
export async function refresh() {
  const me = await api.get('/me');
  state.me = me;
  if (!state.key) await restore();
  if (!state.key) return;
  try {
    await Promise.all([
      ...me.contacts.map(async (k) => (k.code = (await c.open(state.key, k.sealed, `contact/${k.id}`)).code)),
      ...me.envelopes.map(async (e) => (e.data = await c.openOwn(e, state.key))),
    ]);
  } catch {
    await forget();
    throw new Error('Une donnée du coffre ne correspond pas à ta clé. Elle a pu être altérée sur le serveur. Reconnecte-toi, et n’y écris rien si le message revient.');
  }
}
export async function register({ name, email, password, code }) {
  const raw = c.randomBytes(32);
  const [p, { code: recoveryCode, ...r }] = [await wrapPassword(password, raw), await wrapRecovery(raw)];
  await api.post('/auth/register', { name, email, code, ...p, ...r });
  state.me = { user: { email: email.trim().toLowerCase() } };
  await keep(await c.importKey(raw));
  await refresh();
  return recoveryCode;
}
export async function login({ email, password, totp }) {
  const { salt } = await api.post('/auth/prelogin', { email });
  const k = await keysFromPassword(password, salt);
  await api.post('/auth/login', { email, auth: k.auth, totp });
  state.me = await api.get('/me');
  await keep(await c.importKey(await vaultKeyFrom(k.kek, state.me.user.vault, 'vault')));
  await refresh();
}
export async function unlock(password) {
  const { salt, vault } = state.me.user;
  const k = await keysFromPassword(password, salt);
  await keep(await c.importKey(await vaultKeyFrom(k.kek, vault, 'vault')));
  await refresh();
}
export async function recover({ email, code, password, revokeTokens }) {
  const k = await c.recoveryKeys(code);
  const { recovery } = await api.post('/auth/recover/start', { email, recoveryAuth: k.auth });
  const raw = await vaultKeyFrom(k.kek, recovery, 'vault-recovery');
  await api.post('/auth/recover/finish', { email, recoveryAuth: k.auth, revokeTokens, ...(await wrapPassword(password, raw)) });
  state.me = await api.get('/me');
  await keep(await c.importKey(raw));
  await refresh();
}
export async function logout() {
  await api.post('/auth/logout').catch(() => {});
  await forget();
  state.me = null;
}
/** Secret de connexion du mot de passe actuel, pour confirmer une action sensible. */
export const proveIt = async (password) => (await keysFromPassword(password, state.me.user.salt)).auth;
const rawKey = async (password) => {
  const k = await keysFromPassword(password, state.me.user.salt);
  return { auth: k.auth, raw: await vaultKeyFrom(k.kek, state.me.user.vault, 'vault') };
};
export async function changePassword(current, next) {
  const { auth, raw } = await rawKey(current);
  const w = await wrapPassword(next, raw);
  await api.post('/me/password', { auth, salt: w.salt, newAuth: w.auth, vault: w.vault });
  await refresh();
}
export async function newRecovery(password) {
  const { auth, raw } = await rawKey(password);
  const { code, ...r } = await wrapRecovery(raw);
  await api.post('/me/recovery', { auth, ...r });
  return code;
}

// ---------------------------------------------------------------- proches
async function credentials(id) {
  const code = c.newCode();
  const proof = c.b64(c.randomBytes(32));
  return { code, body: { sealed: await c.seal(state.key, { code }, `contact/${id}`), lock: await c.seal(await c.contactKey(code), { proof }, `lock/${id}`), proof } };
}
export async function addContact(fields) {
  const id = crypto.randomUUID();
  await api.post('/vault/contacts', { id, ...fields, ...(await credentials(id)).body });
  await refresh();
  return id;
}
const codeOf = (id) => state.me.contacts.find((k) => k.id === id).code;
const envelopesOf = (id) => state.me.envelopes.filter((e) => e.recipients.some((r) => r.id === id));
/** Version suivante d'une enveloppe, prête à envoyer. */
async function nextVersion(e, { data = e.data, recipients = e.recipients.map((r) => r.id), quorum = e.quorum, delayHours = e.delayHours, codes = {} } = {}) {
  const packed = await c.packEnvelope({ id: e.id, revision: e.revision + 1, content: data, recipients: recipients.map((id) => ({ id, code: codes[id] || codeOf(id) })), quorum: Math.max(1, Math.min(quorum, recipients.length)), vaultKey: state.key });
  return { id: e.id, ...packed, delayHours, files: (data.files || []).map((f) => f.id) };
}
export async function renewCode(id) {
  const { code, body } = await credentials(id);
  const envelopes = await Promise.all(envelopesOf(id).map((e) => nextVersion(e, { codes: { [id]: code } })));
  await api.put(`/vault/contacts/${id}/code`, { ...body, envelopes });
  await refresh();
}
export async function removeContact(id) {
  const envelopes = await Promise.all(envelopesOf(id).map((e) => nextVersion(e, { recipients: e.recipients.map((r) => r.id).filter((x) => x !== id) })));
  await api.del(`/vault/contacts/${id}`, { envelopes });
  await refresh();
}

// ---------------------------------------------------------------- enveloppes
export async function saveEnvelope(envelope, changes) {
  const e = envelope || { id: crypto.randomUUID(), revision: 0, recipients: [] };
  await api.put(`/vault/envelopes/${e.id}`, await nextVersion(e, changes));
  await refresh();
  return e.id;
}
export async function uploadFile(file) {
  const max = state.about.maxFileMb;
  if (file.size > max * 1048576) throw new Error(`« ${file.name} » dépasse ${max} Mo.`);
  const key = c.randomBytes(32);
  const id = crypto.randomUUID();
  await api.put(`/vault/files/${id}`, await c.sealFile(key, id, new Uint8Array(await file.arrayBuffer())));
  return { id, name: file.name, type: file.type, size: file.size, key: c.b64(key) };
}
export const readFile = async (f) => c.openFile(f, await api.get(`/vault/files/${f.id}`, { raw: true }));

export const contactUrl = (k, withCode = false) => `${location.origin}${location.pathname}#/p/${k.token}${withCode ? `/${k.code}` : ''}`;
