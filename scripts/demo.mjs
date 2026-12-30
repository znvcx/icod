// Démonstration : une base jetable, un compte rempli, et un canal qui garde les messages au lieu de les envoyer.
import fs from 'node:fs';
import path from 'node:path';
import { argon2id } from '@noble/hashes/argon2.js';
import * as c from '../public/js/crypto.js';

const dir = path.resolve(import.meta.dirname, '../data-demo');
fs.rmSync(dir, { recursive: true, force: true });
Object.assign(process.env, { DATA_DIR: dir, ICOD_DEMO: 'true', APP_SECRET: c.b64(c.randomBytes(32)), PORT: process.env.PORT || '3401', HOST: '127.0.0.1', TELEMETRY_URL: process.env.TELEMETRY_URL ?? '' });
await import('../src/server.js');

const site = `http://127.0.0.1:${process.env.PORT}`;
let cookie = '';
async function call(method, url, body) {
  const r = await fetch(`${site}/api${url}`, { method, headers: { 'x-icod': '1', 'content-type': 'application/json', origin: site, cookie }, body: body && JSON.stringify(body) });
  cookie = r.headers.get('set-cookie')?.split(';')[0] || cookie;
  const data = await r.json();
  if (!r.ok) throw new Error(`${url} : ${data.error}`);
  return data;
}
const email = 'demo@exemple.org';
const password = 'phare brume cartable tilleul';
const salt = c.randomBytes(16);
const keys = await c.passwordKeys(argon2id(c.utf8(password), salt, { t: 3, m: 65536, p: 1, dkLen: 32 }));
const vaultKey = c.randomBytes(32);
const recovery = c.newCode();
const rec = await c.recoveryKeys(recovery);
const wrapped = { key: c.b64(vaultKey) };
await call('POST', '/auth/register', { name: 'Camille', email, salt: c.b64(salt), auth: keys.auth, vault: await c.seal(keys.kek, wrapped, 'vault'), recoveryAuth: rec.auth, recovery: await c.seal(rec.kek, wrapped, 'vault-recovery') });
await call('POST', '/connections/channels', { driver: 'essai', label: 'Ma messagerie', config: {} });
const people = {};
for (const [name, guardian] of [['Éloïse', true], ['Marc', true], ['Yasmine', false]]) {
  const id = crypto.randomUUID();
  const code = c.newCode();
  const proof = c.b64(c.randomBytes(32));
  await call('POST', '/vault/contacts', { id, name, guardian, email: `${name.normalize('NFD').replace(/[^A-Za-z]/g, '').toLowerCase()}@exemple.org`, sealed: await c.seal(vaultKey, { code }, `contact/${id}`), lock: await c.seal(await c.contactKey(code), { proof }, `lock/${id}`), proof });
  people[name] = { id, code, proof };
}
for (const [title, body, to, delayHours, quorum] of [
  ['Les premiers jours', 'Le chat mange matin et soir, les croquettes sont sous l’évier.\nLa clé de la cave est chez Yasmine.\n\nPrévenez mon travail, le numéro est sur le frigo.', ['Éloïse', 'Marc'], 0, 1],
  ['Lettre à Éloïse', 'Si tu lis cette lettre, c’est que je ne peux plus te le dire moi-même.', ['Éloïse'], 0, 1],
  ['Accès numériques et comptes', 'Gestionnaire de mots de passe : …', ['Éloïse', 'Marc', 'Yasmine'], 168, 2],
  ['Pour tes trente ans', 'J’aurais voulu être là.', ['Yasmine'], 8760, 1],
]) {
  const id = crypto.randomUUID();
  await call('PUT', `/vault/envelopes/${id}`, { ...(await c.packEnvelope({ id, revision: 1, content: { title, body, files: [] }, recipients: to.map((n) => people[n]), quorum, vaultKey })), delayHours, files: [] });
}
const me = await call('GET', '/me');
await call('PUT', '/me/protocol', me.protocol.config);
await call('POST', '/me/protocol/start');
await fetch(`${site}/api/portal/contact/open`, { method: 'POST', headers: { 'x-icod': '1', 'content-type': 'application/json', 'x-token': me.contacts[0].token }, body: JSON.stringify({ proof: people['Éloïse'].proof }) });
console.log(`  Démonstration : ${email}, mot de passe « ${password} »\n  Page d’Éloïse : ${site}/#/p/${me.contacts[0].token}\n  Son code      : ${people['Éloïse'].code}\n`);
