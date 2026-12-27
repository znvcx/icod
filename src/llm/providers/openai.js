import { httpError } from '../errors.js';
import { safeRequest } from '../../lib/net.js';

/** OpenAI officiel, ou tout serveur compatible (Mistral, OpenRouter, Groq, DeepSeek, xAI, Ollama, LM Studio). */
export async function complete({ apiKey, model, baseUrl, provider }, { system, prompt, maxTokens = 1600, temperature = 0.6, json = false }) {
  const official = provider === 'openai';
  const url = `${(baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')}/chat/completions`;
  const body = {
    model,
    messages: [
      ...(system ? [{ role: 'system', content: system }] : []),
      { role: 'user', content: prompt },
    ],
    ...(json ? { response_format: { type: 'json_object' } } : {}),
  };
  if (official) {
    const effort = /^gpt-6(\.1-terra|-luna)/.test(model) ? 'none' : /^gpt-5(-mini|-nano)?(-\d{4}-\d{2}-\d{2})?$/.test(model) ? 'minimal' : null;
    if (effort) body.reasoning_effort = effort;
    body.max_completion_tokens = effort === 'none' ? maxTokens : Math.max(maxTokens, 2000);
  } else {
    body.max_tokens = maxTokens;
    body.temperature = temperature;
  }
  const headers = { 'content-type': 'application/json' };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  const res = official
    ? await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(90_000) })
    : await safeRequest(url, { headers, body: JSON.stringify(body) });
  if (!res.ok) throw await httpError(provider, res, apiKey);
  const data = await res.json();
  return String(data.choices?.[0]?.message?.content ?? '').trim();
}
