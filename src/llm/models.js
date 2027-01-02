import { PROVIDERS, baseUrlFor, providerName } from './index.js';
import { LLMError, httpError, redactSecret } from './errors.js';
import { safeRequest } from '../lib/net.js';

const NOT_CHAT = /embed|whisper|tts|dall-e|image|imagen|veo|lyria|banana|audio|realtime|live|moderation|transcri|sora|babbage|davinci|instruct|search|guard|ocr|voxtral|robotics|computer-use|deep-research|imagine|video|voice|multi-agent|aqa|playai|orpheus/i;
const NOT_OPENAI_CHAT = /codex|-pro(-|$)|^(?!gpt-|o\d|chatgpt-)/i;

async function getJSON(provider, url, headers, apiKey, custom = false) {
  const res = custom
    ? await safeRequest(url, { method: 'GET', headers, timeout: 20_000, maxBytes: 12 * 1024 * 1024 })
    : await fetch(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(20_000) });
  if (res.ok) return res.json();
  if (res.status === 404) throw new LLMError('Ce serveur ne donne pas la liste de ses modèles.', { status: 404, provider });
  throw await httpError(provider, res, apiKey);
}

async function anthropic(apiKey) {
  const data = await getJSON('anthropic', 'https://api.anthropic.com/v1/models?limit=1000', { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }, apiKey);
  return (data.data || []).map((m) => ({ id: m.id, name: m.display_name }));
}

async function gemini(apiKey) {
  const { models = [] } = await getJSON('gemini', 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { 'x-goog-api-key': apiKey }, apiKey);
  return models
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => ({ id: m.name.replace(/^models\//, ''), name: m.displayName }))
    .filter((m) => !NOT_CHAT.test(m.id));
}

async function openai(provider, apiKey, baseUrl) {
  const url = `${(baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')}/models`;
  const custom = provider !== 'openai';
  const body = await getJSON(provider, url, apiKey ? { authorization: `Bearer ${apiKey}` } : {}, apiKey, custom);
  return (Array.isArray(body) ? body : body.data || [])
    .filter((m) => typeof m?.id === 'string')
    .filter((m) => {
      if (provider === 'openai_compatible') return !/embed|whisper/i.test(m.id);
      if (provider === 'openrouter') return !m.id.endsWith(':batch') && (m.architecture?.output_modalities || ['text']).join() === 'text';
      if (provider === 'mistral') return m.capabilities?.completion_chat !== false && !NOT_CHAT.test(m.id);
      return m.active !== false && !NOT_CHAT.test(m.id) && !(provider === 'openai' && NOT_OPENAI_CHAT.test(m.id));
    })
    .map((m) => ({ id: m.id, name: provider === 'openrouter' ? m.name : null }));
}

/** Liste triée des modèles disponibles : [{ id, name, suggested }]. */
export async function listModels({ provider, apiKey, baseUrl }) {
  let found;
  try {
    found = provider === 'anthropic' ? await anthropic(apiKey) : provider === 'gemini' ? await gemini(apiKey) : await openai(provider, apiKey, baseUrlFor(provider, baseUrl));
  } catch (err) {
    if (err instanceof LLMError) {
      const badKey = [401, 403].includes(err.status) || (err.status === 400 && /api key/i.test(err.message));
      throw badKey ? new LLMError(`${providerName(provider)} refuse cette clé. Vérifie qu’elle est complète et active.`, { status: err.status, provider }) : err;
    }
    throw new LLMError(`Impossible de lire la liste des modèles : ${redactSecret(err.message, apiKey)}`, { provider });
  }
  const advised = PROVIDERS[provider].models;
  const seen = new Set();
  return found
    .filter((m) => m.id.length <= 120 && !seen.has(m.id) && seen.add(m.id))
    .map((m) => ({ id: m.id, name: m.name && m.name !== m.id ? m.name : null, suggested: advised.includes(m.id) }))
    .sort((a, b) => b.suggested - a.suggested || (a.suggested ? advised.indexOf(a.id) - advised.indexOf(b.id) : a.id.localeCompare(b.id, 'fr', { numeric: true })));
}
