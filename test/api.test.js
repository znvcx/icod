import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { member, Client, base, q, outbox, protocol, skip, close, setSettings, runJobs, c } from './helpers.mjs';
import { isPrivateIp, assertPublicUrl } from '../src/lib/net.js';

after(close);
const mails = (to) => outbox.filter((m) => m.to === to);
const clear = () => (outbox.length = 0);
const phase = (m) => protocol.phaseOf(protocol.protocolOf(m.id));
/** Passe l'échéance, puis tous les rappels et le sursis d'un réglage par défaut (3 rappels, 24 h). */
const untilGrace = async (m) => {
  await skip(m.id, 24 * 8);
  for (let i = 0; i < 3; i++) await skip(m.id, 25);
};

test('déroulé complet : rappels, déclenchement, ouverture, enveloppe différée, fausse alerte', async () => {
  const a = await member('a@exemple.org');
  await a.channel();
  const lea = await a.contact('Léa'.normalize('NFD').replace(/\W/g, ''));
  const fileKey = c.randomBytes(32);
  const file = crypto.randomUUID();
  await a.ok('PUT', `/vault/files/${file}`, await c.sealFile(fileKey, file, c.utf8('testament')));
  await a.envelope({ title: 'Lettre', body: 'Tout est dans le tiroir', files: [{ id: file, name: 't.txt', key: c.b64(fileKey) }] }, [lea], { files: [file] });
  await a.envelope({ title: 'Plus tard', body: 'Un mois après' }, [lea], { delayHours: 720 });
  await a.ok('POST', '/me/protocol/start');
  assert.equal(phase(a), 'waiting');

  // Avant l'échéance : le bon code est reconnu, mais rien ne sort.
  assert.deepEqual(await lea.portal.ok('POST', '/portal/contact/open', { proof: lea.proof }), { released: false, envelopes: [] });

  // Une longue absence du serveur ne saute aucun rappel : un seul par délai.
  await skip(a.id, 24 * 60);
  assert.equal(mails(a.email).length, 1);
  await protocol.tick();
  assert.equal(mails(a.email).length, 1);
  await skip(a.id, 25);
  await skip(a.id, 25);
  assert.equal(mails(a.email).length, 3);
  assert.equal(phase(a), 'reminding');
  assert.equal(mails('lea@exemple.org').length, 0);
  await skip(a.id, 25);
  assert.equal(phase(a), 'released');
  await runJobs();
  const [mail] = mails('lea@exemple.org');
  assert.equal(mails('lea@exemple.org').length, 1);
  assert.ok(!JSON.stringify(mail).includes('tiroir'));

  // Avec un mauvais code, même les blocs chiffrés restent fermés.
  assert.equal((await lea.portal.req('POST', '/portal/contact/open', { proof: c.b64(c.randomBytes(32)) })).status, 403);
  const { lock, id } = await lea.portal.ok('GET', '/portal/contact');
  const { proof } = await c.open(await c.contactKey(lea.code), lock, `lock/${id}`);
  const got = await lea.portal.ok('POST', '/portal/contact/open', { proof });
  assert.equal(got.envelopes.length, 1);
  assert.equal(got.later, 1);
  const env = got.envelopes[0];
  const content = await c.openContent(env, await c.openPayload(env, id, lea.code));
  assert.equal(content.body, 'Tout est dans le tiroir');
  const bytes = await lea.portal.ok('POST', '/portal/contact/file', { proof, envelope: env.id, file });
  assert.equal(c.fromUtf8(await c.openFile(content.files[0], bytes)), 'testament');

  // La copie jointe à l'e-mail s'ouvre sans le serveur.
  const copy = JSON.parse(mail.attachments[0].data);
  assert.equal(copy.envelopes.length, 1);
  assert.equal((await c.openContent(copy.envelopes[0], await c.openPayload(copy.envelopes[0], copy.contact, lea.code))).title, 'Lettre');
  assert.equal(c.fromUtf8(await c.openFile(content.files[0], c.unb64(copy.envelopes[0].files[0].data))), 'testament');

  await skip(a.id, 721);
  await runJobs();
  assert.equal(mails('lea@exemple.org').length, 2);
  assert.equal((await lea.portal.ok('POST', '/portal/contact/open', { proof })).envelopes.length, 2);

  // Retour : tout se referme et le proche est rassuré.
  await a.ok('POST', '/me/checkin');
  await runJobs();
  assert.match(mails('lea@exemple.org').at(-1).subject, /va bien/);
  assert.equal((await lea.portal.ok('POST', '/portal/contact/open', { proof })).released, false);
  assert.equal((await lea.portal.req('POST', '/portal/contact/file', { proof, envelope: env.id, file })).status, 404);
  assert.equal(phase(a), 'waiting');
});

test('les enveloppes immédiates partent dans le premier e-mail, même si l’horloge avance pendant le déclenchement', async (t) => {
  clear();
  const a = await member('horloge@exemple.org');
  await a.channel();
  const mia = await a.contact('Mia');
  await a.envelope({ title: 'Lettre', body: 'Bonjour' }, [mia]);
  await a.ok('POST', '/me/protocol/start');
  const real = Date.now;
  let extra = 0;
  t.mock.method(Date, 'now', () => real() + extra++);
  await skip(a.id, 24 * 8);
  for (let i = 0; i < 3; i++) await skip(a.id, 25);
  await runJobs();
  t.mock.restoreAll();
  assert.equal(phase(a), 'released');
  assert.equal(mails('mia@exemple.org').length, 1);
  assert.equal(JSON.parse(mails('mia@exemple.org')[0].attachments[0].data).envelopes.length, 1);
});

test('le lien d’un rappel ne valide rien à la lecture, et ne sert qu’une fois', async () => {
  clear();
  const a = await member('lien@exemple.org');
  await a.channel();
  await a.contact('Zoe');
  await a.ok('POST', '/me/protocol/start');
  await skip(a.id, 24 * 8);
  const token = mails(a.email)[0].link.split('/vie/')[1];
  const link = new Client({ 'x-token': token });
  assert.equal((await link.ok('GET', '/portal/checkin')).name, 'Camille');
  assert.equal(phase(a), 'reminding');
  await link.ok('POST', '/portal/checkin');
  assert.equal(phase(a), 'waiting');
  assert.equal((await link.req('POST', '/portal/checkin')).status, 404);
});

test('personnes de confiance : une réponse suffit à tout arrêter, l’accélération demande le code', async () => {
  clear();
  const a = await member('garde@exemple.org');
  await a.channel();
  const max = await a.contact('Max', { guardian: true });
  const ida = await a.contact('Ida', { guardian: true });
  const { protocol: p } = await a.ok('GET', '/me');
  await a.ok('PUT', '/me/protocol', { ...p.config, guardianQuorum: 2 });
  await a.ok('POST', '/me/protocol/start');
  assert.equal((await max.portal.req('POST', '/portal/contact/vote', { news: true })).status, 409);
  await untilGrace(a);
  assert.equal(phase(a), 'alert');
  await runJobs();
  assert.equal(mails('max@exemple.org').length, 1);
  await max.portal.ok('POST', '/portal/contact/vote', { news: true });
  assert.equal(phase(a), 'waiting');
  await untilGrace(a);
  assert.equal(phase(a), 'alert');
  assert.equal((await max.portal.req('POST', '/portal/contact/vote', { news: false })).status, 403);
  await max.portal.ok('POST', '/portal/contact/vote', { news: false, proof: max.proof });
  assert.equal(phase(a), 'alert');
  await ida.portal.ok('POST', '/portal/contact/vote', { news: false, proof: ida.proof });
  assert.equal(phase(a), 'released');
});

test('enregistrer le déroulé ne raccourcit pas le report accordé par une personne de confiance', async () => {
  const a = await member('report@exemple.org');
  await a.channel();
  const noa = await a.contact('Noa', { guardian: true });
  await a.ok('POST', '/me/protocol/start');
  // Rien n'est encore enregistré : le premier enregistrement suit le rythme par défaut du moment.
  const initial = protocol.protocolOf(a.id).next_due;
  setSettings({ defaultEveryDays: 30 });
  const { protocol: fresh } = await a.ok('GET', '/me');
  await a.ok('PUT', '/me/protocol', fresh.config);
  setSettings({ defaultEveryDays: 7 });
  assert.ok(protocol.protocolOf(a.id).next_due > initial);
  await a.ok('PUT', '/me/protocol', { ...fresh.config, everyHours: 168 });
  await untilGrace(a);
  await noa.portal.ok('POST', '/portal/contact/vote', { news: true });
  const due = protocol.protocolOf(a.id).next_due;
  const { protocol: p } = await a.ok('GET', '/me');
  await a.ok('PUT', '/me/protocol', { ...p.config, cover: 'Autre texte' });
  assert.equal(protocol.protocolOf(a.id).next_due, due);
  await a.ok('PUT', '/me/protocol', { ...p.config, everyHours: 48 });
  assert.equal(protocol.protocolOf(a.id).next_due, due);
  // Un rythme plus long repousse l'échéance ; revenir à un rythme court s'arrête au report.
  await a.ok('PUT', '/me/protocol', { ...p.config, everyHours: 720 });
  assert.ok(protocol.protocolOf(a.id).next_due > due);
  await a.ok('PUT', '/me/protocol', { ...p.config, everyHours: 48 });
  assert.equal(protocol.protocolOf(a.id).next_due, due);
  // Un signe de vie ouvre un nouveau cycle : le report ne compte plus.
  await a.ok('POST', '/me/checkin');
  await a.ok('PUT', '/me/protocol', { ...p.config, everyHours: 24 });
  assert.ok(protocol.protocolOf(a.id).next_due < due);
});

test('pause ou arrêt : les confirmations des personnes de confiance sont remises à zéro', async () => {
  const a = await member('pause-garde@exemple.org');
  await a.channel();
  const max = await a.contact('Max', { guardian: true });
  const ida = await a.contact('Ida', { guardian: true });
  const { protocol: p } = await a.ok('GET', '/me');
  await a.ok('PUT', '/me/protocol', { ...p.config, guardianQuorum: 2 });
  await a.ok('POST', '/me/protocol/start');
  await untilGrace(a);
  await max.portal.ok('POST', '/portal/contact/vote', { news: false, proof: max.proof });
  assert.equal((await max.portal.ok('GET', '/portal/contact')).ask.confirmed, true);

  await a.ok('POST', '/me/protocol/pause', { days: 2 });
  await a.ok('POST', '/me/protocol/resume');
  await untilGrace(a);
  assert.equal((await max.portal.ok('GET', '/portal/contact')).ask.confirmed, false);
  await ida.portal.ok('POST', '/portal/contact/vote', { news: false, proof: ida.proof });
  assert.equal(phase(a), 'alert');

  await a.ok('POST', '/me/protocol/stop', { password: a.password, auth: a.keys.auth });
  await a.ok('POST', '/me/protocol/start');
  await untilGrace(a);
  assert.equal((await ida.portal.ok('GET', '/portal/contact')).ask.confirmed, false);
  await max.portal.ok('POST', '/portal/contact/vote', { news: false, proof: max.proof });
  assert.equal(phase(a), 'alert');
});

test('enveloppe à deux sur trois : le serveur relaie des fragments qu’il ne peut pas lire', async () => {
  const a = await member('quorum@exemple.org');
  await a.channel();
  const [x, y, z] = [await a.contact('Xa'), await a.contact('Ya'), await a.contact('Za')];
  const id = await a.envelope({ title: 'Coffre', body: '4 8 15' }, [x, y, z], { quorum: 2 });
  await a.ok('POST', '/me/protocol/start');
  await untilGrace(a);
  const openAs = async (who) => {
    const env = (await who.portal.ok('POST', '/portal/contact/open', { proof: who.proof })).envelopes[0];
    return { env, part: await c.openPayload(env, who.id, who.code) };
  };
  const X = await openAs(x);
  assert.equal(await c.openContent(X.env, X.part), null);
  const Y = await openAs(y);
  await y.portal.ok('POST', '/portal/contact/share', { proof: y.proof, envelope: id, share: await c.sealShare(Y.part, Y.env) });
  const again = await openAs(x);
  const others = await Promise.all(again.env.others.filter((o) => o.share).map((o) => c.openShare(again.part, again.env, o.share)));
  assert.equal((await c.openContent(again.env, again.part, others)).body, '4 8 15');
});

test('code de détresse : l’écran répond comme d’habitude, l’alerte part, le journal se tait', async () => {
  clear();
  const a = await member('pin@exemple.org');
  await a.channel();
  await a.contact('Noe');
  assert.equal((await a.req('PUT', '/me/pin', { auth: a.keys.auth, pin: 1234, duress: '1234' })).status, 400);
  assert.equal((await a.req('PUT', '/me/pin', { auth: a.keys.auth, pin: 0 })).status, 400);
  assert.equal((await a.req('PUT', '/me/pin', { auth: a.keys.auth, pin: [] })).status, 400);
  await a.ok('PUT', '/me/pin', { auth: a.keys.auth, pin: '1234', duress: '9999' });
  const { protocol: p } = await a.ok('GET', '/me');
  await a.ok('PUT', '/me/protocol', { ...p.config, requirePin: true });
  await a.ok('POST', '/me/protocol/start');
  assert.equal((await a.req('POST', '/me/checkin')).body.code, 'PIN');
  assert.equal((await a.req('POST', '/me/checkin', { pin: '0000' })).status, 403);
  const normal = await a.ok('POST', '/me/checkin', { pin: '1234' });
  await runJobs();
  assert.equal(mails('noe@exemple.org').length, 0);
  const screen = async () => JSON.stringify([(await a.ok('GET', '/connections')).channels, (await a.ok('GET', '/me')).user]);
  const before = await screen();
  assert.deepEqual(await a.ok('POST', '/me/checkin', { pin: '9999' }), normal);
  await runJobs();
  assert.equal(await screen(), before);
  assert.ok(!before.includes('duress'));
  assert.match(mails('noe@exemple.org')[0].subject, /besoin d’aide/);
  assert.ok(!JSON.stringify(await a.ok('GET', '/me/journal')).toLowerCase().includes('détresse'));
});

test('canal en panne : le rappel est retenté et ne compte pas avant 72 heures', async () => {
  const a = await member('panne@exemple.org');
  const { id } = await a.channel();
  await a.contact('Eve');
  await a.ok('POST', '/me/protocol/start');
  await a.ok('PATCH', `/connections/channels/${id}`, { config: { broken: 'oui' } });
  await skip(a.id, 24 * 8);
  const p = protocol.protocolOf(a.id);
  assert.equal(p.sent, '[]');
  assert.ok(p.fail_since);
  assert.ok((await a.ok('GET', '/me')).protocol.failing);
});

test('canal de secours de l’instance : il prend le relais', async () => {
  clear();
  const admin = await member('secours@exemple.org');
  const { id } = await admin.channel();
  setSettings({ fallbackChannel: id });
  const a = await member('sansmail@exemple.org');
  const ch = await a.channel();
  await a.contact('Lou');
  await a.ok('POST', '/me/protocol/start');
  await a.ok('PATCH', `/connections/channels/${ch.id}`, { config: { broken: 'oui' } });
  await skip(a.id, 24 * 8);
  assert.equal(mails(a.email).length, 1);
  setSettings({ fallbackChannel: '' });
});

test('un membre n’atteint rien d’un autre', async () => {
  const a = await member('un@exemple.org');
  const b = await member('deux@exemple.org');
  const k = await a.contact('Ana');
  const e = await a.envelope({ title: 't', body: 'b' }, [k]);
  const { id: ch } = await a.channel();
  for (const [m, url, body] of [
    ['PATCH', `/vault/contacts/${k.id}`, { name: 'x', email: 'x@x.ch' }], ['DELETE', `/vault/contacts/${k.id}`], ['GET', `/vault/contacts/${k.id}/bundle`], ['POST', `/vault/contacts/${k.id}/invite`, {}],
    ['DELETE', `/vault/envelopes/${e}`], ['DELETE', `/connections/channels/${ch}`], ['POST', `/connections/channels/${ch}/test`, {}],
  ]) assert.equal((await b.req(m, url, body)).status, 404, `${m} ${url}`);
  // Ni en réutilisant l'identifiant d'une enveloppe, ni en citant le proche d'un autre.
  const pack = async (id, revision) => ({ ...(await c.packEnvelope({ id, revision, content: {}, recipients: [k], vaultKey: b.vaultKey })), delayHours: 0, files: [] });
  assert.equal((await b.req('PUT', `/vault/envelopes/${e}`, await pack(e, 2))).status, 404);
  const fresh = crypto.randomUUID();
  assert.equal((await b.req('PUT', `/vault/envelopes/${fresh}`, await pack(fresh, 1))).status, 400);
  assert.equal((await b.req('GET', '/admin')).status, 403);
  assert.equal((await new Client().req('GET', '/me')).status, 401);
  assert.equal((await a.req('POST', '/me/checkin', {}, { 'x-icod': '' })).status, 403);
});

test('sans session, le corps volumineux des proches n’est même pas lu', async () => {
  // Un JSON mal formé donnerait 400 s’il était analysé avant le contrôle de la session.
  const res = await fetch(`${base}/api/vault/contacts`, { method: 'POST', headers: { 'x-icod': '1', 'content-type': 'application/json' }, body: '{' });
  assert.equal(res.status, 401);
});

test('la base ne contient aucun texte en clair, ni de quoi attaquer un mot de passe', async () => {
  const a = await member('clair@exemple.org');
  const k = await a.contact('Bob');
  await a.envelope({ title: 'TITRE-SECRET', body: 'CORPS-SECRET' }, [k]);
  await a.ok('POST', '/connections/channels', { driver: 'mailgun', config: { domain: 'mg.exemple.org', region: 'eu', apiKey: 'key-TRES-SECRET', from: 'v@exemple.org' } });
  const dump = JSON.stringify(['users', 'contacts', 'envelopes', 'recipients', 'channels', 'sessions'].map((t) => q.all(`SELECT * FROM ${t}`)));
  for (const s of ['TITRE-SECRET', 'CORPS-SECRET', 'TRES-SECRET', k.code, a.keys.auth, a.recoveryCode, k.proof]) assert.ok(!dump.includes(s), s);
  assert.ok(!JSON.stringify(await a.ok('GET', '/connections')).includes('TRES-SECRET'));
});

test('édition simultanée : la version la plus ancienne est refusée', async () => {
  const a = await member('edit@exemple.org');
  const k = await a.contact('Ugo');
  const id = await a.envelope({ title: '1' }, [k]);
  await a.envelope({ title: '2' }, [k], { id, revision: 2 });
  await assert.rejects(a.envelope({ title: '2 bis' }, [k], { id, revision: 2 }), /409/);
  assert.equal((await a.req('DELETE', `/vault/contacts/${k.id}`)).status, 409);
});

test('nouveau code ou retrait d’un proche : ses enveloppes suivent toutes, ou rien ne change', async () => {
  const a = await member('carte@exemple.org');
  const [k, other] = [await a.contact('Val'), await a.contact('Wim')];
  const ids = [await a.envelope({ title: 'un' }, [k, other]), await a.envelope({ title: 'deux' }, [k])];
  const code = c.newCode();
  const proof = c.b64(c.randomBytes(32));
  const reseal = async (id, revision, recipients) => ({ id, delayHours: 0, files: [], ...(await c.packEnvelope({ id, revision, content: { title: 'v' + revision }, recipients, vaultKey: a.vaultKey })) });
  const body = { sealed: await c.seal(a.vaultKey, { code }, `contact/${k.id}`), lock: await c.seal(await c.contactKey(code), { proof }, `lock/${k.id}`), proof };
  const next = { id: k.id, code };
  assert.equal((await a.req('PUT', `/vault/contacts/${k.id}/code`, { ...body, envelopes: [await reseal(ids[0], 2, [next, other])] })).status, 409);
  assert.equal((await k.portal.ok('GET', '/portal/contact')).name, 'Val');
  await a.ok('PUT', `/vault/contacts/${k.id}/code`, { ...body, envelopes: [await reseal(ids[0], 2, [next, other]), await reseal(ids[1], 2, [next])] });
  assert.equal((await k.portal.req('GET', '/portal/contact')).status, 404);
  const copy = await a.ok('GET', `/vault/contacts/${k.id}/bundle`);
  for (const e of copy.envelopes) assert.equal((await c.openContent(e, await c.openPayload(e, k.id, code))).title, 'v2');
  await a.ok('DELETE', `/vault/contacts/${k.id}`, { envelopes: [await reseal(ids[0], 3, [other]), await reseal(ids[1], 3, [])] });
  assert.equal((await a.ok('GET', '/me')).contacts.length, 1);
});

test('mot de passe oublié : le code de secours rend le coffre', async () => {
  const a = await member('oubli@exemple.org');
  const rec = await c.recoveryKeys(a.recoveryCode);
  const n = new Client();
  const { recovery } = await n.ok('POST', '/auth/recover/start', { email: a.email, recoveryAuth: rec.auth });
  const { key } = await c.open(rec.kek, recovery, 'vault-recovery');
  assert.equal(key, c.b64(a.vaultKey));
  const keys = await c.passwordKeys(c.randomBytes(32));
  await n.ok('POST', '/auth/recover/finish', { email: a.email, recoveryAuth: rec.auth, salt: c.b64(c.randomBytes(16)), auth: keys.auth, vault: await c.seal(keys.kek, { key }, 'vault') });
  assert.equal((await a.req('GET', '/me')).status, 401);
  assert.equal((await n.req('POST', '/auth/login', { email: a.email, auth: a.keys.auth })).status, 401);
  await n.ok('POST', '/auth/login', { email: a.email, auth: keys.auth });

  // Les jetons d'API ne tombent que si la récupération le demande.
  const { token } = await n.ok('POST', '/connections/tokens', { scopes: ['status'], auth: keys.auth });
  const tool = new Client({ authorization: `Bearer ${token}`, 'x-icod': '' });
  const finish = { email: a.email, recoveryAuth: rec.auth, salt: c.b64(c.randomBytes(16)), auth: keys.auth, vault: await c.seal(keys.kek, { key }, 'vault') };
  await n.ok('POST', '/auth/recover/finish', finish);
  await tool.ok('GET', '/v1/status');
  await n.ok('POST', '/auth/recover/finish', { ...finish, revokeTokens: true });
  assert.equal((await tool.req('GET', '/v1/status')).status, 401);
});

test('adresse inconnue : même forme de réponse, sel stable', async () => {
  const n = new Client();
  const one = await n.ok('POST', '/auth/prelogin', { email: 'personne@exemple.org' });
  assert.deepEqual(await n.ok('POST', '/auth/prelogin', { email: 'personne@exemple.org' }), one);
  assert.match(one.salt, /^[\w-]{22}$/);
});

test('API : autorisations par jeton, signe de vie, pause', async () => {
  const a = await member('api@exemple.org');
  await a.channel();
  await a.contact('Kim');
  await a.ok('POST', '/me/protocol/start');
  assert.equal((await a.req('POST', '/connections/tokens', { label: 'Téléphone', scopes: ['checkin'], auth: c.b64(c.randomBytes(32)) })).status, 403);
  const { token } = await a.ok('POST', '/connections/tokens', { label: 'Téléphone', scopes: ['checkin'], auth: a.keys.auth });
  assert.ok((await a.ok('GET', '/me/journal')).some((j) => j.event === 'security' && j.detail === 'Jeton d’API créé : Téléphone'));
  const api = new Client({ authorization: `Bearer ${token}`, 'x-icod': '' });
  await skip(a.id, 24 * 8);
  assert.equal(phase(a), 'reminding');
  assert.ok((await api.ok('POST', '/v1/checkin', { source: 'réveil' })).next_due);
  assert.equal(phase(a), 'waiting');
  assert.equal((await api.req('GET', '/v1/status')).status, 403);
  assert.equal((await new Client({ authorization: 'Bearer icod_faux' }).req('POST', '/v1/checkin')).status, 401);
  const full = new Client({ authorization: `Bearer ${(await a.ok('POST', '/connections/tokens', { scopes: ['pause', 'status', 'ask'], auth: a.keys.auth })).token}` });
  assert.equal((await full.ok('POST', '/v1/pause', { days: 5 })).phase, 'paused');
  await skip(a.id, 24 * 6);
  assert.equal((await full.ok('GET', '/v1/status')).phase, 'waiting');
  await full.ok('POST', '/v1/ask');
  await protocol.tick();
  assert.equal((await full.ok('GET', '/v1/status')).reminders_sent, 1);
});

test('automatisation : modèle rempli, signature vérifiable, réseau local refusé par défaut', async () => {
  const seen = [];
  const hook = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => (seen.push({ headers: req.headers, body }), res.end('ok')));
  }).listen(0, '127.0.0.1');
  await new Promise((r) => hook.once('listening', r));
  const a = await member('auto@exemple.org', 'Jo "le" Test');
  await a.channel();
  await a.contact('Rio');
  const input = { label: 'Maison', url: `http://127.0.0.1:${hook.address().port}/x`, events: ['checkin'], body: '{"qui":"{{nom}}","quoi":"{{event}}"}', headers: [['x-cle', 'abc']] };
  assert.equal((await a.req('POST', '/connections/automations', input)).status, 400);
  setSettings({ allowPrivateUrls: true });
  await a.ok('POST', '/connections/automations', input);
  await a.ok('POST', '/me/protocol/start');
  await a.ok('POST', '/me/checkin');
  await runJobs();
  setSettings({ allowPrivateUrls: false });
  hook.close();
  assert.equal(seen.length, 1);
  assert.deepEqual(JSON.parse(seen[0].body), { qui: 'Jo "le" Test', quoi: 'checkin' });
  assert.equal(seen[0].headers['x-cle'], 'abc');
  const { secret } = (await a.ok('GET', '/connections')).automations[0];
  const [, t, v1] = /^t=(\d+),v1=(\w+)$/.exec(seen[0].headers['x-icod-signature']);
  assert.equal(v1, crypto.createHmac('sha256', secret).update(`${t}.${seen[0].body}`).digest('hex'));
});

test('échéances : même heure locale malgré le changement d’heure', () => {
  const at = (iso, hour) => new Date(protocol.atHour(Date.parse(iso), 'Europe/Zurich', hour)).toISOString();
  assert.equal(at('2027-01-10T15:42:10Z', 9), '2027-01-10T08:00:00.000Z');
  assert.equal(at('2027-07-10T21:30:00Z', 9), '2027-07-10T07:00:00.000Z');
  // 28 mars 2027 : passage à l'heure d'été à 2 h.
  assert.equal(at('2027-03-28T00:30:00Z', 9), '2027-03-28T07:00:00.000Z');
  // 31 octobre 2027 : retour à l'heure d'hiver.
  assert.equal(at('2027-10-31T00:10:00Z', 9), '2027-10-31T08:00:00.000Z');
});

test('suppression du compte : plus aucune trace', async () => {
  const a = await member('fin@exemple.org');
  await a.channel();
  const k = await a.contact('Pia');
  await a.envelope({ title: 'x' }, [k]);
  assert.equal((await a.req('DELETE', '/me', { auth: c.b64(c.randomBytes(32)) })).status, 403);
  await a.ok('DELETE', '/me', { auth: a.keys.auth });
  for (const t of ['contacts', 'envelopes', 'channels', 'journal', 'protocols']) assert.equal(q.one(`SELECT COUNT(*) n FROM ${t} WHERE user_id = ?`, a.id).n, 0, t);
});

test('protection SSRF : adresses privées, IPv6 encapsulées et protocoles refusés', async () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', '::ffff:127.0.0.1', '::ffff:10.0.0.1', 'fc00::1', 'fe80::1', '64:ff9b::127.0.0.1', '']) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
  for (const ip of ['1.1.1.1', '8.8.8.8', '172.15.255.255', '172.32.0.1', '2606:4700:4700::1111']) {
    assert.equal(isPrivateIp(ip), false, ip);
  }

  await assert.rejects(assertPublicUrl('pas-une-url', false), /URL valide/);
  await assert.rejects(assertPublicUrl('ftp://exemple.org/x', false), /http et https/);
  await assert.rejects(assertPublicUrl('http://1.1.1.1/x', false), /https:\/\//);
  await assert.rejects(assertPublicUrl('http://1.1.1.1/x', true), /https:\/\//);
  await assert.rejects(assertPublicUrl('http://127.0.0.1/x', false), /réseau local/);
  await assert.rejects(assertPublicUrl('https://127.0.0.1/x', false), /réseau local/);
  await assert.rejects(assertPublicUrl('https://[::1]/x', false), /réseau local/);
  await assert.rejects(assertPublicUrl('https://[::ffff:127.0.0.1]/x', false), /réseau local/);
  assert.equal((await assertPublicUrl('https://1.1.1.1/x', false)).hostname, '1.1.1.1');
  assert.equal((await assertPublicUrl('http://127.0.0.1/x', true)).hostname, '127.0.0.1');
  assert.equal((await assertPublicUrl('https://127.0.0.1/x', true)).hostname, '127.0.0.1');
});
