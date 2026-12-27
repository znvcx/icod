import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { member, q, outbox, protocol, skip, close, setSettings, runJobs, H } from './helpers.mjs';
import { GOOGLE } from '../src/destinations/gdrive.js';

const TOKEN = 'jeton-de-liaison-0123456789';
const FILE = crypto.randomBytes(9 * 1024 * 1024); // trois morceaux
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// Une application reliée, un serveur WebDAV et Google, réunis sur un seul serveur d'essai.
const world = { calls: [], dav: new Map(), drive: new Map(), shares: [], down: false, slow: 0, file: FILE, sum: null, google: 'ok', onFile: null };
const read = async (req) => {
  const chunks = [];
  for await (const x of req) chunks.push(x);
  return Buffer.concat(chunks);
};
const server = http.createServer(async (req, res) => {
  const body = await read(req);
  const url = new URL(req.url, 'http://x');
  const json = (status, data, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(data));
  const path = url.pathname;
  if (path.startsWith('/app')) {
    if (world.down) return json(500, {});
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(401, { error: 'non' });
    world.calls.push(`${req.method} ${path}`);
    if (path === '/app') return json(200, { protocol: 'icod-transmission/1', app: 'Agenda', account: 'Famille <b>Test</b>', sections: [{ id: 'notes', label: 'Notes' }, { id: 'sante', label: 'Santé' }], notes: ['Alex n’a pas encore accepté.'] });
    if (path === '/app/exports') {
      world.asked = JSON.parse(body);
      return json(202, { id: 'exp_1', status: world.slow ? 'building' : 'ready', name: '../dossier.zip', size: world.file.length, sha256: world.sum || sha(world.file) });
    }
    if (path === '/app/exports/exp_1/file') {
      await world.onFile?.();
      return res.writeHead(200, { 'content-length': world.file.length }).end(world.file);
    }
    if (req.method === 'DELETE') return json(200, {});
    if (world.slow) world.slow--;
    return json(200, { id: 'exp_1', status: world.slow ? 'building' : 'ready', name: 'dossier.zip', size: world.file.length, sha256: sha(world.file) });
  }
  if (path.startsWith('/dav')) {
    if (req.headers.authorization !== `Basic ${Buffer.from('cam:mdp').toString('base64')}`) return res.writeHead(401).end();
    if (req.method === 'PUT') world.dav.set(decodeURIComponent(path), body);
    if (req.method === 'DELETE') world.dav.delete(decodeURIComponent(path));
    return res.writeHead(req.method === 'MKCOL' ? 405 : 201).end();
  }
  if (path === '/device/code') return json(200, { device_code: 'dev', user_code: 'ABCD-EFGH', verification_url: 'https://www.google.com/device', expires_in: 1800, interval: 5 });
  if (path === '/token') {
    const f = new URLSearchParams(body.toString());
    if (world.google === 'pending') return json(428, { error: 'authorization_pending' });
    if (world.google === 'expired') return json(400, { error: 'invalid_grant' });
    return json(200, f.get('device_code') ? { access_token: 'a', refresh_token: 'r' } : { access_token: 'a' });
  }
  if (path === '/upload/drive/v3/files') return json(200, {}, { location: `${origin}/session?parent=${JSON.parse(body).parents[0]}` });
  if (path === '/session') return world.drive.set(url.searchParams.get('parent'), body), json(200, { id: 'f' });
  if (path.endsWith('/permissions')) {
    const who = JSON.parse(body).emailAddress;
    if (url.searchParams.get('sendNotificationEmail') === 'false' && who.startsWith('sansgoogle')) return json(400, { error: { message: 'notify' } });
    return world.shares.push(who), json(200, {});
  }
  if (path === '/drive/v3/files') {
    const id = `d${world.drive.size + 1}`;
    return world.drive.set(id, JSON.parse(body)), json(200, { id });
  }
  const id = path.split('/').at(-1);
  if (req.method === 'DELETE') return world.drive.delete(id), json(200, {});
  return world.drive.has(id) ? json(200, { id }) : json(404, {});
});
let origin;
before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;
  setSettings({ allowPrivateUrls: true });
  Object.assign(GOOGLE, { auth: origin, api: origin });
});
after(() => {
  server.closeAllConnections();
  server.close();
  close();
});

const mails = (to) => outbox.filter((m) => m.to === to);
const link = () => `${origin}/app#${TOKEN}`;
const trigger = async (m) => {
  await m.ok('POST', '/me/protocol/start');
  await skip(m.id, 24 * 8);
  for (let i = 0; i < 3; i++) await skip(m.id, 25);
  assert.equal(protocol.protocolOf(m.id).status, 'released');
};
/** Fait passer le délai des transmissions, puis un passage. */
const later = async (m) => {
  q.run('UPDATE exports SET next_at = 0 WHERE user_id = ?', m.id);
  q.run('UPDATE export_copies SET next_at = 0');
  await protocol.tick();
  await runJobs();
};
const open = (k) => k.portal.ok('POST', '/portal/contact/open', { proof: k.proof });

test('transmission complète : délai, page du proche, copies, puis retrait au retour', async () => {
  const a = await member('trans@exemple.org');
  await a.channel();
  const lea = await a.contact('Lea');
  const sam = await a.contact('sansgoogle');
  const tom = await a.contact('Tom');
  const { id } = await a.ok('POST', '/links', { link: link() });
  let list = await a.ok('GET', '/links');
  assert.equal(list.links[0].label, 'Agenda');
  assert.equal(list.links[0].contacts.length, 3);
  assert.ok(!JSON.stringify(list).includes(TOKEN), 'le jeton ne se réaffiche jamais');
  await a.ok('PATCH', `/links/${id}`, { sections: ['notes'], contacts: [lea.id, sam.id], delayHours: 48 });

  await a.ok('POST', '/links/destinations', { driver: 'webdav', config: { url: `${origin}/dav`, user: 'cam', password: 'mdp', link: 'https://nuage.exemple.org/s/abc' } });
  assert.equal((await a.req('POST', '/links/destinations', { driver: 'webdav', config: { url: `${origin}/dav`, user: 'cam', password: 'faux' } })).status, 502);
  const g = (await a.ok('POST', '/links/destinations', { driver: 'gdrive', config: { clientId: 'x', clientSecret: 'y' } })).id;
  assert.equal((await a.ok('POST', `/links/destinations/${g}/authorize`)).code, 'ABCD-EFGH');
  world.google = 'pending';
  assert.equal((await a.ok('POST', `/links/destinations/${g}/authorized`)).done, false);
  world.google = 'ok';
  assert.equal((await a.ok('POST', `/links/destinations/${g}/authorized`)).done, true);
  list = await a.ok('GET', '/links');
  assert.ok(list.destinations.every((d) => d.ready && !d.error));
  assert.equal(world.dav.size, 0, 'le fichier d’essai est effacé');

  world.calls.length = 0;
  await trigger(a);
  await runJobs();
  assert.deepEqual(world.calls, [], 'rien n’est demandé avant la fin du délai');
  assert.equal((await open(lea)).exports[0].status, 'waiting');
  assert.equal((await a.req('PATCH', `/links/${id}`, { delayHours: 0 })).status, 409);

  world.slow = 1;
  await later(a);
  assert.equal((await open(lea)).exports[0].status, 'building');
  await later(a);
  assert.deepEqual({ ...world.asked, request: 0 }, { request: 0, reason: 'release', sections: ['notes'], max_bytes: 300 * 1048576 });
  const [ready] = (await open(lea)).exports;
  assert.equal(ready.status, 'ready');
  assert.equal(ready.copies.length, 2);
  assert.ok(Buffer.from(await lea.portal.ok('POST', '/portal/contact/export', { proof: lea.proof, export: ready.id })).equals(FILE));
  assert.ok([...world.dav.values()][0].equals(FILE));
  assert.ok([...world.drive.values()].some((v) => Buffer.isBuffer(v) && v.equals(FILE)));
  assert.deepEqual(world.shares.sort(), ['lea@exemple.org', 'sansgoogle@exemple.org']);
  const told = mails('lea@exemple.org').filter((m) => /dossier/.test(m.subject));
  assert.equal(told.length, 1);
  assert.match(told[0].text, /Bonjour Lea[\s\S]*Camille a prévu[\s\S]*nuage\.exemple\.org/);
  await later(a);
  assert.equal(mails('lea@exemple.org').filter((m) => /dossier/.test(m.subject)).length, 1);

  // Ni sans le code, ni pour un proche qui n'a pas été choisi.
  assert.equal((await lea.portal.req('POST', '/portal/contact/export', { proof: tom.proof, export: ready.id })).status, 403);
  assert.equal((await tom.portal.req('POST', '/portal/contact/export', { proof: tom.proof, export: ready.id })).status, 404);
  assert.deepEqual((await open(tom)).exports, []);
  // En base, rien n'est en clair.
  assert.ok(!Buffer.from(q.one('SELECT data FROM export_parts WHERE export_id = ? AND n = 0', ready.id).data).includes(FILE.subarray(0, 64)));

  await a.ok('POST', '/me/checkin');
  await runJobs();
  assert.equal(q.one('SELECT COUNT(*) n FROM export_parts').n, 0);
  assert.equal(world.dav.size, 0);
  assert.ok(![...world.drive.values()].some(Buffer.isBuffer));
  assert.equal((await lea.portal.req('POST', '/portal/contact/export', { proof: lea.proof, export: ready.id })).status, 404);
  assert.match(mails('sansgoogle@exemple.org').at(-1).subject, /va bien/);
});

test('un retour pendant le délai, ou pendant le transfert, ne laisse rien', async () => {
  const a = await member('retour@exemple.org');
  await a.channel();
  await a.contact('Ana');
  await a.ok('POST', '/links', { link: link() });
  world.calls.length = 0;
  await trigger(a);
  await a.ok('POST', '/me/checkin');
  await later(a);
  assert.deepEqual(world.calls, []);

  await a.ok('POST', '/me/checkin');
  await skip(a.id, 24 * 8);
  for (let i = 0; i < 3; i++) await skip(a.id, 25);
  world.onFile = () => a.ok('POST', '/me/checkin');
  await later(a);
  world.onFile = null;
  assert.equal(q.one('SELECT COUNT(*) n FROM exports WHERE user_id = ?', a.id).n, 0);
  assert.equal(q.one('SELECT COUNT(*) n FROM export_parts').n, 0);
  assert.ok(!mails('ana@exemple.org').some((m) => /dossier/.test(m.subject)));
});

test('une panne de l’application est retentée, un fichier abîmé est refusé', async () => {
  const a = await member('panne@exemple.org');
  await a.channel();
  const bob = await a.contact('Bob');
  await a.ok('POST', '/links', { link: link() });
  await trigger(a);
  world.down = true;
  await later(a);
  assert.match(q.one('SELECT error FROM exports WHERE user_id = ?', a.id).error, /500/);
  world.down = false;
  world.sum = '0'.repeat(64);
  await later(a);
  assert.match(q.one('SELECT error FROM exports WHERE user_id = ?', a.id).error, /incomplet/);
  assert.equal(q.one('SELECT COUNT(*) n FROM export_parts').n, 0);
  world.sum = null;
  await later(a);
  assert.equal((await open(bob)).exports[0].status, 'ready');
});

test('essai : le titulaire voit ce que ses proches recevraient, sans prévenir personne', async () => {
  const a = await member('essai@exemple.org');
  const b = await member('curieux@exemple.org');
  await a.channel();
  await a.contact('Eva');
  const { id } = await a.ok('POST', '/links', { link: link() });
  await a.ok('POST', '/links/destinations', { driver: 'webdav', config: { url: `${origin}/dav`, user: 'cam', password: 'mdp' } });
  await a.ok('POST', `/links/${id}/rehearse`);
  await protocol.tick();
  const { trial } = (await a.ok('GET', '/links')).links[0];
  assert.equal(world.asked.reason, 'trial');
  assert.equal(trial.status, 'ready');
  assert.ok(Buffer.from(await a.ok('GET', `/links/trials/${trial.id}`)).equals(FILE));
  assert.equal((await b.req('GET', `/links/trials/${trial.id}`)).status, 404);
  assert.equal((await b.req('POST', `/links/${id}/rehearse`)).status, 404);
  assert.equal((await b.req('DELETE', `/links/${id}`)).status, 404);
  assert.equal(world.dav.size, 0);
  assert.equal(mails('eva@exemple.org').length, 0);
  q.run('UPDATE exports SET created_at = created_at - ? WHERE id = ?', 25 * H, trial.id);
  await protocol.tick();
  assert.equal((await a.ok('GET', '/links')).links[0].trial, null);
});

test('une liaison en panne depuis un jour est signalée une seule fois', async () => {
  const a = await member('veillee@exemple.org');
  await a.channel();
  await a.ok('POST', '/links', { link: link() });
  const day = async () => {
    q.run('UPDATE links SET checked_at = checked_at - ?, fail_since = fail_since - ? WHERE user_id = ?', 8 * 24 * H, 24 * H + 1, a.id);
    await protocol.tick();
  };
  const warned = () => mails(a.email).filter((m) => /ne pourrait plus/.test(m.subject)).length;
  await day();
  assert.equal(warned(), 0);
  world.down = true;
  await day();
  assert.equal(warned(), 0, 'une panne passagère ne dérange pas');
  await day();
  await day();
  assert.equal(warned(), 1);
  world.down = false;
  await day();
  assert.equal((await a.ok('GET', '/links')).links[0].error, null);
});

test('un lien incomplet, ou une adresse qui parle une autre langue, est refusé', async () => {
  const a = await member('refus@exemple.org');
  for (const bad of ['', 'pas une adresse', `${origin}/app`, `${origin}/app#court`]) assert.equal((await a.req('POST', '/links', { link: bad })).status, 400, bad);
  assert.equal((await a.req('POST', '/links', { link: `${origin}/app#${'z'.repeat(30)}` })).status, 502);
  assert.equal((await a.req('POST', '/links', { link: `${origin}/drive/v3/files/rien#${TOKEN}` })).status, 502);
  setSettings({ allowPrivateUrls: false });
  assert.equal((await a.req('POST', '/links', { link: link() })).status, 400);
  // Un site cité par l'administrateur passe, sans ouvrir les autres ports de la machine.
  setSettings({ trustedHosts: '127.0.0.1, exemple.org' });
  assert.equal((await a.req('POST', '/links', { link: link() })).status, 400);
  setSettings({ trustedHosts: `exemple.org, ${new URL(origin).host}` });
  await a.ok('POST', '/links', { link: link() });
  setSettings({ allowPrivateUrls: true, trustedHosts: '' });
});
