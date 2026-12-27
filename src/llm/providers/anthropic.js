import { LLMError, httpError } from '../errors.js';

const BASE = 'https://api.anthropic.com/v1';
const VERSION = '2023-06-01';
const thinks = (model) => /^claude-(fable|mythos)|^claude-(opus|sonnet|haiku)-5/.test(model);

/** Appel direct à l'API Messages d'Anthropic (sans SDK externe). */
export async function complete({ apiKey, model }, { system, prompt, maxTokens = 1600, temperature = 0.6 }) {
  const body = {
    model,
    max_tokens: thinks(model) ? maxTokens + 4000 : maxTokens,
    ...(system ? { system } : {}),
    messages: [{ role: 'user', content: prompt }],
    ...(thinks(model) ? {} : { temperature }),
  };
  const res = await fetch(`${BASE}/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': VERSION,
    },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw await httpError('anthropic', res, apiKey);
  const msg = await res.json();
  if (msg.stop_reason === 'refusal') throw new LLMError('Claude a refusé de répondre à cette demande.', { provider: 'anthropic', badOutput: true });
  return (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}
