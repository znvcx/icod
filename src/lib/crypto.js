// Chiffrement côté serveur. Il ne remplace jamais celui du navigateur : il s'ajoute autour.
import crypto from 'node:crypto';
import { config } from '../config.js';

let keys = null;
function derived() {
  if (!keys || keys.secret !== config.secret) {
    const sub = (usage) => Buffer.from(crypto.hkdfSync('sha256', config.secret, 'icod', usage, 32));
    keys = { secret: config.secret, key: sub('at-rest:v1'), pepper: sub('verifier:v1') };
  }
  return keys;
}

/** AES-256-GCM lié à `context` : une valeur copiée vers une autre ligne devient indéchiffrable. */
export function encryptBytes(data, context) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', derived().key, iv);
  c.setAAD(Buffer.from(context));
  return Buffer.concat([iv, c.update(data), c.final(), c.getAuthTag()]);
}
export function decryptBytes(data, context) {
  const buf = Buffer.from(data);
  const d = crypto.createDecipheriv('aes-256-gcm', derived().key, buf.subarray(0, 12), { authTagLength: 16 });
  d.setAAD(Buffer.from(context));
  d.setAuthTag(buf.subarray(-16));
  return Buffer.concat([d.update(buf.subarray(12, -16)), d.final()]);
}
export const encrypt = (text, context) => encryptBytes(Buffer.from(text), context).toString('base64url');
export const decrypt = (text, context) => decryptBytes(Buffer.from(text, 'base64url'), context).toString();
export const encryptJson = (value, context) => encrypt(JSON.stringify(value), context);
export const decryptJson = (text, context) => JSON.parse(decrypt(text, context));

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

/** Empreinte poivrée : sans le secret du serveur, une copie de la base ne permet aucun essai hors ligne. */
export const verifier = (value, context) => crypto.createHmac('sha256', derived().pepper).update(`${context}\0${value}`).digest('base64url');
export function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/** Sel stable pour une adresse inconnue : la réponse ne dit pas si le compte existe. */
export const fakeSalt = (email) => crypto.createHmac('sha256', derived().pepper).update(`salt\0${email}`).digest().subarray(0, 16).toString('base64url');

// ---------------------------------------------------------------- TOTP (RFC 6238, SHA-1, 6 chiffres, 30 s)
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const newTotpSecret = () => [...crypto.randomBytes(32)].map((b) => B32[b & 31]).join('');
export function totpAt(secret, step) {
  let bits = '';
  for (const ch of secret) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const k = Buffer.from(bits.match(/.{8}/g).map((b) => Number.parseInt(b, 2)));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', k).update(msg).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** Pas de temps du code accepté, ou 0. `last` : dernier pas utilisé, un code ne sert qu'une fois. */
export function checkTotp(secret, code, last = 0, now = Date.now()) {
  const clean = String(code ?? '').replace(/\s/g, '');
  const step = Math.floor(now / 30_000);
  return [step, step - 1, step + 1].find((s) => s > last && same(totpAt(secret, s), clean)) || 0;
}
