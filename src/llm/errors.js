export class LLMError extends Error {
  constructor(message, { status = 0, provider = '', fatal = false, badOutput = false } = {}) {
    super(message);
    this.name = 'LLMError';
    this.status = status;
    this.provider = provider;
    this.fatal = fatal;
    this.badOutput = badOutput;
  }
}

const NAMES = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  mistral: 'Mistral',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  deepseek: 'DeepSeek',
  xai: 'xAI',
  openai_compatible: 'le serveur compatible OpenAI',
};

export function redactSecret(text, apiKey) {
  let out = String(text || '');
  if (apiKey && apiKey.length >= 4) out = out.replaceAll(apiKey, '***');
  return out
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/\bsk-(?:proj-|ant-[a-z0-9-]+-)?[A-Za-z0-9_-]{8,}/g, 'sk-***')
    .replace(/\bAIza[0-9A-Za-z_-]{16,}/g, 'AIza***');
}

export async function httpError(provider, res, apiKey = '') {
  let detail = '';
  try {
    const body = await res.json();
    const msg = body?.error?.message || body?.message;
    detail = redactSecret(msg || JSON.stringify(body), apiKey);
    if (!msg) detail = detail.slice(0, 200);
  } catch {
    detail = redactSecret(res.statusText, apiKey);
  }
  return apiError(provider, res.status, detail, apiKey);
}

export function apiError(provider, status, rawDetail, apiKey = '') {
  const detail = redactSecret(rawDetail, apiKey);
  const who = NAMES[provider] || provider;
  let message;
  if (status === 401 || status === 403) message = `${who} a refusé la clé API (${status}). Vérifie-la dans les réglages.`;
  else if (status === 404) message = `${who} ne connaît pas ce modèle (${status}). Vérifie son nom dans les réglages.`;
  else if (status === 429) message = `${who} limite le débit ou ton crédit est épuisé (429).`;
  else if (status === 400) message = `${who} a rejeté la requête (400) : ${detail}`;
  else message = `${who} a répondu ${status} : ${detail}`;
  return new LLMError(message, { status, provider, fatal: [400, 401, 403, 404].includes(status) });
}
