import { safeRequest } from '../lib/net.js';
import { HttpError } from '../lib/util.js';

/** Requête vers un service d'envoi ; une réponse d'erreur devient une phrase lisible, sans jamais contenir la clé. */
export async function call(service, url, { headers = {}, body, json, form, hints = {} } = {}) {
  let h = headers;
  if (json) [body, h] = [JSON.stringify(json), { 'content-type': 'application/json', ...h }];
  if (form) {
    const r = new Response(form);
    [body, h] = [Buffer.from(await r.arrayBuffer()), { ...h, 'content-type': r.headers.get('content-type') }];
  }
  let res;
  try {
    res = await safeRequest(url, { method: 'POST', headers: h, body, timeout: 30_000, maxBytes: 256 * 1024 });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, `${service} ne répond pas (${err.name === 'TimeoutError' ? 'délai dépassé' : err.code || err.message}).`);
  }
  if (res.ok) return res;
  if (hints[res.status]) throw new HttpError(502, hints[res.status]);
  const text = await res.text();
  let said = '';
  try {
    const j = JSON.parse(text);
    said = j.message || j.description || j.error?.message || j.error || '';
  } catch {}
  throw new HttpError(502, `${service} a répondu ${res.status}${typeof said === 'string' && said ? ` : ${said.slice(0, 200)}` : '.'}`);
}
export const basic = (user, pass) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
export const FROM = [
  { key: 'from', label: 'Adresse d’expédition', type: 'email', required: true, placeholder: 'veille@exemple.org' },
  { key: 'fromName', label: 'Nom d’expéditeur', type: 'text', placeholder: 'Le nom que tes proches reconnaîtront' },
];
export const sender = (c) => (c.fromName ? `"${c.fromName.replace(/["<>\\]/g, '')}" <${c.from}>` : c.from);
