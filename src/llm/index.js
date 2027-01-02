import * as openai from './providers/openai.js';
import * as anthropic from './providers/anthropic.js';
import * as gemini from './providers/gemini.js';
import { LLMError, redactSecret } from './errors.js';

export { LLMError };

/** Fournisseurs pris en charge. Le premier modèle de chaque liste est proposé par défaut. */
export const PROVIDERS = {
  anthropic: { label: 'Anthropic (Claude)', models: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'], keyUrl: 'https://console.anthropic.com/settings/keys' },
  openai: { label: 'OpenAI', models: ['gpt-5-mini', 'gpt-6-luna', 'gpt-6.1-terra'], keyUrl: 'https://platform.openai.com/api-keys' },
  gemini: { label: 'Google Gemini', models: ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.1-pro-preview'], keyUrl: 'https://aistudio.google.com/apikey' },
  mistral: { label: 'Mistral AI', models: ['mistral-medium-latest', 'mistral-small-latest', 'mistral-large-latest'], baseUrl: 'https://api.mistral.ai/v1', keyUrl: 'https://console.mistral.ai/api-keys' },
  openrouter: { label: 'OpenRouter', models: ['anthropic/claude-sonnet-5.5', 'openai/gpt-5-mini', 'google/gemini-3.6-flash'], baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys' },
  groq: { label: 'Groq', models: ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b'], baseUrl: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys' },
  deepseek: { label: 'DeepSeek', models: ['deepseek-chat'], baseUrl: 'https://api.deepseek.com/v1', keyUrl: 'https://platform.deepseek.com/api_keys' },
  xai: { label: 'Grok (xAI)', models: ['grok-4.3', 'grok-4.7'], baseUrl: 'https://api.grok.com/v1', keyUrl: 'https://console.x.ai' },
  openai_compatible: { label: 'Autre serveur compatible OpenAI (Infomaniak, Ollama, LM Studio)', short: 'Serveur compatible OpenAI', models: [], custom: true },
};

const clientFor = (provider) => (provider === 'anthropic' ? anthropic : provider === 'gemini' ? gemini : PROVIDERS[provider] ? openai : null);

export const providerName = (p) => PROVIDERS[p]?.short || PROVIDERS[p]?.label || p;
export const baseUrlFor = (provider, custom) => (provider === 'openai_compatible' ? custom : PROVIDERS[provider]?.baseUrl || null);

async function run(ai, opts) {
  const client = clientFor(ai.provider);
  if (!client) throw new LLMError(`Fournisseur inconnu : ${ai.provider}`, { fatal: true });
  const call = { ...ai, baseUrl: baseUrlFor(ai.provider, ai.baseUrl) };
  try {
    return await client.complete(call, opts);
  } catch (err) {
    if (err instanceof LLMError) throw err;
    const reason = err.name === 'TimeoutError' || err.cause?.name === 'TimeoutError' ? 'délai dépassé' : redactSecret(err.message, ai.apiKey);
    throw new LLMError(`Impossible de joindre ${PROVIDERS[ai.provider]?.label || ai.provider} : ${reason}`, { provider: ai.provider });
  }
}

export async function completeText(ai, opts) {
  const text = await run(ai, { ...opts, json: false });
  if (!text) throw new LLMError('Le modèle a renvoyé une réponse vide.', { provider: ai.provider, badOutput: true });
  return text;
}

export async function completeJSON(ai, opts) {
  const text = await run(ai, { ...opts, json: true });
  return parseJSON(text);
}

function tryParseObject(raw) {
  try {
    const val = JSON.parse(raw);
    return val && typeof val === 'object' && !Array.isArray(val) ? val : null;
  } catch {
    return null;
  }
}

function extractBalancedJSON(text) {
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let j = i; j < text.length; j++) {
      const ch = text[j];
      if (escape) {
        escape = false;
        continue;
      }
      if (inString) {
        if (ch === '\\') escape = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') {
        depth--;
        if (depth === 0) {
          const parsed = tryParseObject(text.slice(i, j + 1));
          if (parsed) return parsed;
          break;
        }
      }
    }
  }
  return null;
}

export function parseJSON(text) {
  const t = String(text || '').trim();
  const direct = tryParseObject(t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, ''));
  if (direct) return direct;
  for (const m of t.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    const fenced = tryParseObject(m[1].trim());
    if (fenced) return fenced;
  }
  const balanced = extractBalancedJSON(t);
  if (balanced) return balanced;
  throw new LLMError('Le modèle a renvoyé une réponse illisible (JSON attendu).', { badOutput: true });
}
