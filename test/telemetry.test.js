// Statistiques communes : rien ne part sans accord, jamais un nombre de comptes, et le retrait efface l'instance.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const received = [];
let answer = 200;
const central = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    received.push(JSON.parse(raw));
    res.writeHead(answer, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: answer === 200 }));
  });
});
await new Promise((r) => central.listen(0, '127.0.0.1', r));
process.env.TELEMETRY_URL = `http://127.0.0.1:${central.address().port}/`;
const { member, Client, close, setSettings } = await import('./helpers.mjs');
const { config } = await import('../src/config.js');
const { version } = await import('../src/app.js');
after(() => {
  close();
  central.close();
  central.closeAllConnections();
});

const PATH = '/admin/telemetry';
const pause = () => new Promise((r) => setTimeout(r, 150));
const until = async (ok) => {
  for (let i = 0; i < 100 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 30));
  assert.ok(await ok(), 'délai dépassé');
};
const admin = await member('admin@exemple.org');
const other = await member('membre@exemple.org');

test('la question est posée au seul administrateur, et rien ne part avant sa réponse', async () => {
  assert.equal((await admin.ok('GET', '/me')).telemetryAsk, true);
  assert.equal((await other.ok('GET', '/me')).telemetryAsk, false);
  for (const c of [other, new Client()]) {
    assert.ok([401, 403].includes((await c.req('GET', PATH)).status));
    assert.ok([401, 403].includes((await c.req('POST', PATH, { enabled: true })).status));
  }
  assert.equal((await admin.req('POST', PATH, { enabled: 'oui' })).status, 400);
  await pause();
  assert.equal(received.length, 0);
});

test('non : la question ne revient pas, rien ne part', async () => {
  assert.equal((await admin.ok('POST', PATH, { enabled: false })).enabled, false);
  assert.equal((await admin.ok('GET', '/me')).telemetryAsk, false);
  await pause();
  assert.equal(received.length, 0);
});

test('oui : un seul envoi, sans aucun nombre', async () => {
  await admin.ok('POST', PATH, { enabled: true });
  await until(async () => (await admin.ok('GET', PATH)).lastSentAt);
  await admin.ok('POST', PATH, { enabled: true });
  await pause();
  assert.equal(received.length, 1);
  const { instance, ...rest } = received[0];
  assert.match(instance, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.deepEqual(rest, { app: 'icod', version });
});

test('le panneau de réglages ne montre ni ne change ce choix', async () => {
  assert.ok(!JSON.stringify(await admin.ok('GET', '/admin')).includes(received[0].instance));
  setSettings({ telemetry: { enabled: false } });
  assert.equal((await admin.ok('GET', PATH)).enabled, true);
});

test('arrêt : l’instance demande son retrait, et un nouvel accord prend un autre numéro', async () => {
  await admin.ok('POST', PATH, { enabled: false });
  await until(() => received.length === 2);
  assert.deepEqual(received[1], { instance: received[0].instance, retirer: true });
  await pause();
  await admin.ok('POST', PATH, { enabled: true });
  await until(() => received.length === 3);
  assert.notEqual(received[2].instance, received[0].instance);
  await pause();
});

test('service en panne : l’application répond, le choix est gardé', async () => {
  answer = 500;
  await admin.ok('POST', PATH, { enabled: false });
  await until(() => received.length === 4);
  await admin.ok('POST', PATH, { enabled: true });
  const s = await admin.ok('GET', PATH);
  assert.deepEqual([s.enabled, s.lastSentAt], [true, null]);
});

test('TELEMETRY_URL vide : ni question, ni envoi', async () => {
  await pause();
  config.telemetryUrl = '';
  const n = received.length;
  assert.equal((await admin.ok('GET', PATH)).available, false);
  await admin.ok('POST', PATH, { enabled: false });
  await admin.ok('POST', PATH, { enabled: true });
  assert.equal((await admin.ok('GET', '/me')).telemetryAsk, false);
  await pause();
  assert.equal(received.length, n);
});
