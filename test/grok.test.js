// Grok (xAI) : ce que son API attend de différent d'OpenAI, vérifié contre un faux serveur.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { close, setSettings } from './helpers.mjs';
import { PROVIDERS, completeJSON } from '../src/llm/index.js';
import { listModels } from '../src/llm/models.js';

// Un faux xAI : il garde la dernière requête et refuse la clé « xai-mauvaise-cle ».
let sent;
const server = http.createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  sent = { url: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null };
  res.setHeader('content-type', 'application/json');
  if (sent.auth === 'Bearer xai-mauvaise-cle') {
    res.statusCode = 400;
    return res.end(JSON.stringify({ code: 'invalid-argument', error: 'Incorrect API key provided. You can obtain an API key from https://console.x.ai.' }));
  }
  if (req.url === '/v1/models') {
    return res.end(JSON.stringify({ data: ['grok-4.7', 'grok-imagine-image-2.0', 'grok-imagine-video', 'grok-voice-3.0', 'grok-4.20-multi-agent-0309', 'grok-4.3'].map((id) => ({ id })) }));
  }
  res.end(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 2 } }));
});
const official = PROVIDERS.xai.baseUrl;
before(async () => {
  setSettings({ allowPrivateUrls: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  PROVIDERS.xai.baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
});
after(() => {
  server.close();
  server.closeAllConnections();
  close();
});

const ask = (model, apiKey = 'xai-bonne-cle') => completeJSON({ provider: 'xai', model, apiKey }, { system: 's', prompt: 'p', maxTokens: 300 });

test('Grok : adresse officielle, réflexion au plus bas selon le modèle', async () => {
  assert.equal(official, 'https://api.grok.com/v1');
  for (const [model, effort] of [['grok-4.3', 'none'], ['grok-4.5', 'low'], ['grok-4.7', 'low'], ['grok-4.20-0309-reasoning', undefined], ['grok-build-0.1', undefined]]) {
    await ask(model);
    assert.equal(sent.url, '/v1/chat/completions');
    assert.equal(sent.auth, 'Bearer xai-bonne-cle');
    assert.equal(sent.body.reasoning_effort, effort, model);
    assert.equal(sent.body.max_completion_tokens, 300);
    assert.equal(sent.body.max_tokens, undefined);
  }
});

test('Grok : une clé fausse (400 chez xAI) est annoncée comme refusée, sans la montrer', async () => {
  for (const run of [() => ask('grok-4.3', 'xai-mauvaise-cle'), () => listModels({ provider: 'xai', apiKey: 'xai-mauvaise-cle' })]) {
    await assert.rejects(run, (err) => err.status === 401 && /refus/.test(err.message) && !err.message.includes('mauvaise'));
  }
});

test('Grok : seuls les modèles de conversation sont proposés, les conseillés d’abord', async () => {
  const models = await listModels({ provider: 'xai', apiKey: 'xai-bonne-cle' });
  assert.deepEqual(models.map((m) => m.id), ['grok-4.3', 'grok-4.7']);
  assert.ok(models.every((m) => m.suggested) && PROVIDERS.xai.models[0] === 'grok-4.3');
});
