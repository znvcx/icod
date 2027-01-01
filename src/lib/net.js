// Requêtes sortantes vers des adresses choisies par un membre (webhook, ntfy, API) :
// protection SSRF, redirections vérifiées, taille plafonnée.
import dns from 'node:dns';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { pipeline, Readable } from 'node:stream';
import { getSetting } from '../services/settings.js';
import { HttpError } from './util.js';

// Nom et version seulement : rien qui identifie le membre ou son instance.
const UA = `ICOD/${JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version}`;
const PRIVATE_MSG = 'Vue de ce serveur, cette adresse mène au réseau local : ICOD la refuse. Si tu fais confiance à ce site, un administrateur peut ajouter son nom dans Administration, Réseau, « Sites locaux de confiance ».';
const PUBLIC_HTTP_MSG = 'Les adresses publiques doivent utiliser https://.';

const blocked = new net.BlockList();
for (const [addr, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(addr, prefix, 'ipv4');
for (const [addr, prefix] of [
  // Les IPv4 encapsulées (::ffff:7f00:1 = 127.0.0.1) sont vérifiées d'office par BlockList contre les règles IPv4.
  ['::', 96], // ::, ::1 et IPv4-compatibles (::127.0.0.1)
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48], // NAT64 local
  ['2001::', 32], // Teredo
  ['2002::', 16], // 6to4
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
]) blocked.addSubnet(addr, prefix, 'ipv6');

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) return blocked.check(ip, 'ipv4');
  if (net.isIPv6(ip)) return blocked.check(ip, 'ipv6');
  return true;
}

/**
 * Réseau interne permis pour cette adresse : partout, ou pour les seuls sites cités par un administrateur.
 * Un site hébergé sur la même machine qu'ICOD se résout souvent en adresse privée. Le port compte :
 * citer un site n'ouvre pas les autres services de sa machine.
 */
function privateAllowed(url) {
  if (getSetting('allowPrivateUrls')) return true;
  return getSetting('trustedHosts').toLowerCase().split(/[\s,;]+/).some((h) => h && h.replace(/^https?:\/\//, '').replace(/\/.*$/, '') === url.host);
}

/** Valide une URL http(s) dont le domaine ne mène pas au réseau interne. Renvoie l'objet URL. */
export async function assertPublicUrl(raw, allowPrivate) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, "Cette adresse n'est pas une URL valide.");
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new HttpError(400, 'Seules les adresses http et https sont acceptées.');
  allowPrivate ??= privateAllowed(url);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol === 'http:' && !allowPrivate) {
    if (net.isIP(host) && isPrivateIp(host)) throw new HttpError(400, PRIVATE_MSG);
    throw new HttpError(400, PUBLIC_HTTP_MSG);
  }
  if (allowPrivate && url.protocol === 'https:') return url;
  let addrs;
  try {
    addrs = await dns.promises.lookup(host, { all: true });
  } catch {
    throw new HttpError(400, `Le domaine ${url.hostname} est introuvable.`);
  }
  if (!allowPrivate && addrs.some((a) => isPrivateIp(a.address))) throw new HttpError(400, PRIVATE_MSG);
  if (url.protocol === 'http:' && addrs.some((a) => !isPrivateIp(a.address))) throw new HttpError(400, PUBLIC_HTTP_MSG);
  return url;
}

/**
 * Résolution DNS au moment de la connexion : l'adresse réellement utilisée est revérifiée.
 * Sans cela, un domaine pourrait répondre « adresse publique » à la vérification puis
 * « 127.0.0.1 » à la connexion (rebinding DNS).
 */
function makeLookup(protocol, allowPrivate) {
  return (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
      if (err) return callback(err);
      if (!allowPrivate && addrs.some((a) => isPrivateIp(a.address))) return callback(new HttpError(400, PRIVATE_MSG));
      if (protocol === 'http:' && addrs.some((a) => !isPrivateIp(a.address))) return callback(new HttpError(400, PUBLIC_HTTP_MSG));
      if (options.all) return callback(null, addrs);
      callback(null, addrs[0].address, addrs[0].family);
    });
  };
}

const isStream = (body) => typeof body?.[Symbol.asyncIterator] === 'function';

function request(url, { method = 'GET', headers = {}, body, signal, allowPrivate = privateAllowed(url) }) {
  const mod = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(url, { method, headers: { 'User-Agent': UA, 'Accept-Encoding': 'gzip, deflate, br', ...headers }, lookup: makeLookup(url.protocol, allowPrivate), signal }, resolve);
    req.on('error', reject);
    if (isStream(body)) pipeline(Readable.from(body), req, (err) => err && reject(err));
    else req.end(body);
  });
}

function decoded(res) {
  const decoder = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress }[
    String(res.headers['content-encoding'] || '').toLowerCase()
  ];
  if (!decoder) return res;
  const out = decoder();
  pipeline(res, out, () => {});
  return out;
}

/** Corps de la réponse, plafonné. truncate : au-delà, garde le début au lieu d'échouer. */
async function readCapped(res, max, truncate = false) {
  if (!truncate && Number(res.headers['content-length']) > max) {
    res.destroy();
    throw new Error('réponse trop volumineuse');
  }
  const chunks = [];
  let size = 0;
  // La limite porte sur le contenu décompressé : une petite archive ne peut pas exploser en mémoire.
  for await (const chunk of decoded(res)) {
    size += chunk.length;
    if (size > max && truncate) {
      chunks.push(chunk.subarray(0, max - size + chunk.length));
      break;
    }
    if (size > max) {
      res.destroy();
      throw new Error('réponse trop volumineuse');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * Requête protégée vers un serveur choisi par l'utilisateur (webhook, canal d’envoi) :
 * adresse revérifiée à la connexion (rebinding DNS), aucune redirection suivie (elle emporterait
 * la clé API ailleurs), réponse plafonnée. Renvoie un objet proche de Response (ok, status, json…).
 */
export async function safeRequest(raw, { method = 'POST', headers = {}, body, timeout = 90_000, maxBytes = 2 * 1024 * 1024 } = {}) {
  const signal = AbortSignal.timeout(timeout);
  const target = await assertPublicUrl(String(raw));
  // Un corps envoyé au fil de l'eau annonce lui-même sa taille.
  const length = body === undefined || isStream(body) ? {} : { 'Content-Length': Buffer.byteLength(body) };
  // Node annonce un délai dépassé comme un simple abandon (ABORT_ERR) : les appelants attendent TimeoutError.
  const late = (err) => {
    throw signal.aborted && !(err instanceof HttpError) ? Object.assign(new Error('délai dépassé', { cause: err }), { name: 'TimeoutError' }) : err;
  };
  const res = await request(target, { method, headers: { ...headers, ...length }, body, signal }).catch(late);
  const status = res.statusCode;
  if (status >= 300 && status < 400) {
    res.resume();
    throw new Error(`redirection refusée (${status})`);
  }
  const text = (await readCapped(res, maxBytes).catch(late)).toString('utf8');
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: res.statusMessage || '',
    headers: res.headers,
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

/** Même protection, pour un gros fichier : le corps est lu au fil de l'eau et s'arrête au-delà de maxBytes. */
export async function safeDownload(raw, { headers = {}, timeout = 1_800_000, maxBytes } = {}) {
  const res = await request(await assertPublicUrl(String(raw)), { headers: { ...headers, 'Accept-Encoding': 'identity' }, signal: AbortSignal.timeout(timeout) });
  if (res.statusCode !== 200) {
    res.destroy();
    return { ok: false, status: res.statusCode };
  }
  // Une connexion muette ne doit pas bloquer les transferts suivants.
  res.setTimeout(60_000, () => res.destroy(new Error('connexion interrompue')));
  async function* body() {
    let size = 0;
    for await (const chunk of res) {
      size += chunk.length;
      if (size > maxBytes) {
        res.destroy();
        throw new HttpError(413, 'L’export dépasse la taille autorisée sur ce serveur.');
      }
      yield chunk;
    }
  }
  return { ok: true, status: 200, body: body() };
}
