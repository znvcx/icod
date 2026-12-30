// Lance l'application sur une base jetable, avec un client qui chiffre comme le navigateur.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as c from '../public/js/crypto.js';
import { initConfig, loadConfig } from '../src/config.js';
import { initDb } from '../src/db/index.js';
import { createApp } from '../src/app.js';
import { outbox } from '../src/channels/index.js';
import * as protocol from '../src/services/protocol.js';
import { runJobs } from '../src/services/deliver.js';
import { setSettings } from '../src/services/settings.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icod-test-'));
const config = initConfig(loadConfig({ TELEMETRY_URL: '', ...process.env, DATA_DIR: dir, APP_SECRET: 'x'.repeat(40), ICOD_DEMO: 'true', SETUP_CODE: '' }));
export const { db, q, tx } = initDb(config.dbPath);
protocol.setManual(true);
export { createApp, outbox, protocol, runJobs, setSettings, c };

const server = createApp().listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
export const base = `http://127.0.0.1:${server.address().port}`;
export function close() {
  server.close();
  server.closeAllConnections();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

export const H = 3_600_000;
/** Recule toutes les dates d'un compte : c'est comme si `hours` heures avaient passé. */
export async function skip(userId, hours) {
  const ms = hours * H;
  const p = protocol.protocolOf(userId);
  const b = (v) => (v == null ? null : v - ms);
  q.run('UPDATE protocols SET last_checkin=?, next_due=?, sent=?, alert_at=?, released_at=?, paused_until=?, fail_since=?, postponed_until=? WHERE user_id=?', b(p.last_checkin), b(p.next_due), JSON.stringify(JSON.parse(p.sent).map(b)), b(p.alert_at), b(p.released_at), b(p.paused_until), b(p.fail_since), b(p.postponed_until), userId);
  await protocol.tick();
}

export class Client {
  constructor(headers = {}) {
    this.headers = headers;
  }
  async req(method, url, body, extra = {}) {
    const raw = body instanceof Uint8Array;
    const res = await fetch(`${base}/api${url}`, {
      method,
      headers: { 'x-icod': '1', 'content-type': raw ? 'application/octet-stream' : 'application/json', cookie: this.cookie || '', ...this.headers, ...extra },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : new Uint8Array(await res.arrayBuffer()) };
  }
  async ok(...a) {
    const r = await this.req(...a);
    if (r.status >= 300) throw new Error(`${a[0]} ${a[1]} : ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  }
}

/** Compte complet : la clé du coffre reste dans l'objet, comme elle resterait dans le navigateur. */
export async function member(email, name = 'Camille') {
  const m = new Client();
  m.email = email;
  m.keys = await c.passwordKeys(c.randomBytes(32));
  m.vaultKey = c.randomBytes(32);
  m.recoveryCode = c.newCode();
  const rec = await c.recoveryKeys(m.recoveryCode);
  await m.ok('POST', '/auth/register', {
    name, email, salt: c.b64(c.randomBytes(16)), auth: m.keys.auth, recoveryAuth: rec.auth,
    vault: await c.seal(m.keys.kek, { key: c.b64(m.vaultKey) }, 'vault'), recovery: await c.seal(rec.kek, { key: c.b64(m.vaultKey) }, 'vault-recovery'),
  });
  m.id = q.one('SELECT id FROM users WHERE email = ?', email).id;
  m.contact = async (who, extra = {}) => {
    const code = c.newCode();
    const id = crypto.randomUUID();
    const proof = c.b64(c.randomBytes(32));
    await m.ok('POST', '/vault/contacts', { id, name: who, email: `${who.toLowerCase()}@exemple.org`, sealed: await c.seal(m.vaultKey, { code }, `contact/${id}`), lock: await c.seal(await c.contactKey(code), { proof }, `lock/${id}`), proof, ...extra });
    const token = (await m.ok('GET', '/me')).contacts.find((k) => k.id === id).token;
    return { id, code, proof, portal: new Client({ 'x-token': token }) };
  };
  m.envelope = async (content, recipients, { delayHours = 0, quorum = 1, files = [], id = crypto.randomUUID(), revision = 1 } = {}) => {
    await m.ok('PUT', `/vault/envelopes/${id}`, { ...(await c.packEnvelope({ id, revision, content, recipients, quorum, vaultKey: m.vaultKey })), delayHours, files });
    return id;
  };
  m.channel = () => m.ok('POST', '/connections/channels', { driver: 'essai', config: {} });
  return m;
}
