// Infomaniak (Suisse), branché comme serveur compatible OpenAI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonFormat } from '../src/llm/infomaniak.js';

const URL_BASE = 'https://api.infomaniak.com/2/ai/4242/openai/v1';

test('Infomaniak : réponse JSON demandée par un schéma, « json_object » ailleurs', () => {
  const format = jsonFormat(`${URL_BASE}/chat/completions`);
  assert.equal(format.type, 'json_schema');
  assert.equal(format.json_schema.schema.type, 'object');
  for (const url of ['https://api.mistral.ai/v1', 'https://api.infomaniak.com.exemple.org/v1', 'pas une adresse']) {
    assert.deepEqual(jsonFormat(url), { type: 'json_object' });
  }
});
