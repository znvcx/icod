import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { member, setSettings, close } from './helpers.mjs';
import { parseJSON } from '../src/llm/index.js';
import { redactSecret } from '../src/llm/errors.js';

let mockServer;
let mockUrl;
let lastPrompt = '';
let nextReply = '';

test.before(async () => {
  mockServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      if (req.url?.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ data: [{ id: 'mock-model-1' }, { id: 'text-embedding-3' }] }));
      }
      const body = JSON.parse(raw || '{}');
      lastPrompt = body.messages?.at(-1)?.content || '';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: nextReply } }] }));
    });
  });
  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  mockUrl = `http://127.0.0.1:${mockServer.address().port}/v1`;
});

test.after(() => {
  mockServer.close();
  mockServer.closeAllConnections();
  close();
});

test('parseJSON extrait un objet JSON propre ou entouré de texte', () => {
  assert.deepEqual(parseJSON('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJSON('Voici :\n```json\n{"ok":true}\n```'), { ok: true });
  assert.deepEqual(parseJSON('Réponse brute : {"x":[1,2]} fin.'), { x: [1, 2] });
  assert.throws(() => parseJSON('pas de json ici'));
});

test('redactSecret masque les clés API', () => {
  assert.equal(redactSecret('Erreur Bearer abcdef123456', ''), 'Erreur Bearer ***');
  assert.equal(redactSecret('Clé sk-ant-api03-1234567890 invalide', ''), 'Clé sk-*** invalide');
  assert.equal(redactSecret('Fuite ma-cle-secrete-99', 'ma-cle-secrete-99'), 'Fuite ***');
});

test('gestion des moteurs IA : clé masquée, isolation entre membres et SSRF', async () => {
  const alice = await member('alice-ai@exemple.org', 'Alice');
  const bob = await member('bob-ai@exemple.org', 'Bob');

  const { providers } = await alice.ok('GET', '/me/ai/providers');
  assert.ok(providers.anthropic && providers.openai && providers.gemini && providers.mistral && providers.openai_compatible);

  // SSRF : adresse locale refusée par défaut
  const ssrf = await alice.req('POST', '/me/ai/engines', { provider: 'openai_compatible', model: 'llama3', baseUrl: 'http://127.0.0.1:11434/v1' });
  assert.equal(ssrf.status, 400);

  // Ajout d'un moteur Anthropic : la clé ne ressort jamais en clair
  const secretKey = 'sk-ant-api03-secret-value-12345';
  const created = await alice.ok('POST', '/me/ai/engines', { provider: 'anthropic', model: 'claude-sonnet-5-5', apiKey: secretKey, label: 'Mon Claude' });
  assert.equal(created.isDefault, true);
  assert.equal(created.keyHint, 'sk-…2345');
  assert.equal(JSON.stringify(created).includes(secretKey), false);

  const meAlice = await alice.ok('GET', '/me');
  assert.equal(meAlice.ai.count, 1);

  // Isolation : Bob ne voit ni ne modifie le moteur d'Alice
  const bobList = await bob.ok('GET', '/me/ai/engines');
  assert.equal(bobList.engines.length, 0);
  const bobPatch = await bob.req('PATCH', `/me/ai/engines/${created.id}`, { label: 'Volé' });
  assert.equal(bobPatch.status, 404);
  const bobDel = await bob.req('DELETE', `/me/ai/engines/${created.id}`);
  assert.equal(bobDel.status, 404);

  // Mise à jour sans renvoyer de clé : conserve keyHint
  const updated = await alice.ok('PATCH', `/me/ai/engines/${created.id}`, { label: 'Claude écriture' });
  assert.equal(updated.label, 'Claude écriture');
  assert.equal(updated.keyHint, 'sk-…2345');

  // Suppression
  await alice.ok('DELETE', `/me/ai/engines/${created.id}`);
  assert.equal((await alice.ok('GET', '/me/ai/engines')).engines.length, 0);
});

test('assistants IA : test, liste de modèles, idées, rédaction, déroulé et accompagnement', async () => {
  setSettings({ allowPrivateUrls: true });
  try {
    const camille = await member('camille-ai@exemple.org', 'Camille');
    const models = await camille.ok('POST', '/me/ai/models', { provider: 'openai_compatible', baseUrl: mockUrl });
    assert.deepEqual(models.models.map((m) => m.id), ['mock-model-1']);

    const engine = await camille.ok('POST', '/me/ai/engines', { provider: 'openai_compatible', model: 'mock-model-1', baseUrl: mockUrl });

    nextReply = 'Connexion opérationnelle.';
    const tested = await camille.ok('POST', `/me/ai/engines/${engine.id}/test`);
    assert.equal(tested.ok, true);
    assert.equal(tested.answer, 'Connexion opérationnelle.');

    nextReply = JSON.stringify({
      ideas: [{ title: 'Mes animaux', why: 'Pour organiser leur garde rapidement.', delayHours: 0, body: 'Vétérinaire : [à compléter]' }],
    });
    const ideas = await camille.ok('POST', '/me/ai/assist', { task: 'ideas', situation: 'Un chat et un appartement.' });
    assert.equal(ideas.ideas.length, 1);
    assert.equal(ideas.ideas[0].title, 'Mes animaux');
    assert.match(lastPrompt, /Un chat/);

    nextReply = 'QUI PRÉVENIR\n- [à compléter]';
    const draft = await camille.ok('POST', '/me/ai/assist', { task: 'draft', action: 'structure', title: 'Premiers jours', instruction: 'appeler ma soeur' });
    assert.equal(draft.text, 'QUI PRÉVENIR\n- [à compléter]');

    nextReply = JSON.stringify({
      summary: 'Un rythme hebdomadaire avec un sursis confortable.',
      everyHours: 168,
      graceHours: 72,
      guardianHours: 48,
      guardianQuorum: 0,
      postponeDays: 30,
      reminders: [{ after: 0 }, { after: 24 }, { after: 48 }],
      envelopeTips: ['Envoie la fiche des premiers jours dès le départ.'],
    });
    const plan = await camille.ok('POST', '/me/ai/assist', { task: 'plan', situation: 'Je voyage souvent.', current: { everyHours: 168, guardians: 0, envelopes: 2 } });
    assert.equal(plan.everyHours, 168);
    assert.equal(plan.reminders.length, 3);
    assert.equal(plan.guardianQuorum, 0);

    nextReply = JSON.stringify({
      subject: 'Un message de {{nom}}',
      text: 'Bonjour {{proche}},\nCe message vous est transmis à la demande {{de_nom}}.',
    });
    const cover = await camille.ok('POST', '/me/ai/assist', { task: 'cover', tone: 'calme, digne et rassurant' });
    assert.equal(cover.subject, 'Un message de {{nom}}');
    assert.match(cover.text, /\{\{proche\}\}/);
  } finally {
    setSettings({ allowPrivateUrls: false });
  }
});
