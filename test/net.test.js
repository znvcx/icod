// Un service qui accepte la connexion puis se tait : le membre doit lire « délai dépassé », pas un code interne.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { close, setSettings } from './helpers.mjs';
import { DRIVERS } from '../src/channels/index.js';
import webdav from '../src/destinations/webdav.js';
import { safeRequest } from '../src/lib/net.js';

const server = http.createServer((req, res) => {
  if (req.url === '/coupe') return req.socket.destroy();
  // Début de réponse, puis plus rien.
  if (req.url === '/moitie') res.writeHead(200, { 'content-length': 100 }).write('début');
});
let url;
before(async () => {
  setSettings({ allowPrivateUrls: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  server.closeAllConnections();
  close();
});

test('safeRequest signale un délai dépassé, avant ou pendant la réponse', async () => {
  for (const path of ['/muet', '/moitie']) {
    await assert.rejects(safeRequest(url + path, { body: 'x', timeout: 150 }), { name: 'TimeoutError', message: 'délai dépassé' });
  }
  async function* body() {
    yield Buffer.from('x');
  }
  await assert.rejects(safeRequest(`${url}/muet`, { method: 'PUT', body: body(), timeout: 150 }), { name: 'TimeoutError' });
});

test('une connexion coupée n’est pas présentée comme un délai dépassé', async () => {
  await assert.rejects(safeRequest(`${url}/coupe`, { body: 'x', timeout: 5000 }), { code: 'ECONNRESET' });
});

test('canal et destination muets donnent un message lisible', async (t) => {
  const real = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', () => real(150));
  const message = { subject: 'Essai', short: 'Essai', attachments: [] };
  await assert.rejects(DRIVERS.webhook.send({ url: `${url}/muet` }, message), { message: 'Le webhook ne répond pas (délai dépassé).' });
  await assert.rejects(webdav.check({ url, user: 'a', password: 'b' }), { message: 'Le serveur WebDAV ne répond pas (délai dépassé).' });
});
