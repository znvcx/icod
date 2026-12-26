// Toute la cryptographie de bout en bout. Module pur : il sert au navigateur, à l'ouvreuse hors ligne
// et aux tests Node, sans dépendance. Rien ici ne parle au réseau.
//
// Uniquement du chiffrement symétrique (AES-256-GCM, HKDF-SHA-256) et un partage de Shamir :
// aucune clé publique, donc rien qu'un ordinateur quantique pourrait casser par l'algorithme de Shor.
const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
export const utf8 = (s) => enc.encode(s);
export const fromUtf8 = (b) => dec.decode(b);

export function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64(text) {
  const s = atob(String(text).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// ---------------------------------------------------------------- dérivation et chiffrement

/** Clé ou secret dérivé d'une matière à forte entropie, séparé par son usage. */
export async function derive(material, usage, salt = '') {
  const base = await subtle.importKey('raw', material, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8(salt), info: utf8(`icod/v1/${usage}`) }, base, 256));
}

export const importKey = (raw) => subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
const asKey = (key) => (key instanceof Uint8Array ? importKey(key) : key);

/** Chiffre des octets. `context` est authentifié : un bloc déplacé vers un autre emplacement ne s'ouvre plus. */
export async function sealBytes(key, bytes, context) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(`icod/v1/${context}`) }, await asKey(key), bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}
export async function openBytes(key, sealed, context) {
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: sealed.subarray(0, 12), additionalData: utf8(`icod/v1/${context}`) }, await asKey(key), sealed.subarray(12)));
}

/** Objet JSON chiffré. La longueur est arrondie : la taille du bloc ne dit presque rien du texte. */
export async function seal(key, value, context, block = 64) {
  const json = utf8(JSON.stringify(value));
  const padded = new Uint8Array(Math.ceil(json.length / block) * block).fill(32);
  padded.set(json);
  return b64(await sealBytes(key, padded, context));
}
export const open = async (key, sealed, context) => JSON.parse(fromUtf8(await openBytes(key, unb64(sealed), context)));

// ---------------------------------------------------------------- codes à recopier

// Base 32 sans I, L, O ni U : aucun caractère ne se confond à la lecture.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Code de 30 caractères (150 bits), par groupes de cinq. */
export const newCode = () => [...randomBytes(30)].map((b, i) => (i && i % 5 === 0 ? '-' : '') + ALPHABET[b & 31]).join('');

/** Remet au propre un code saisi à la main ; null s'il ne peut pas être complet. */
export function cleanCode(input) {
  const s = String(input ?? '').toUpperCase().replace(/[\s\-–—_.]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return s.length === 30 && [...s].every((c) => ALPHABET.includes(c)) ? s.match(/.{5}/g).join('-') : null;
}
const codeBytes = (code) => {
  const clean = cleanCode(code);
  if (!clean) throw new Error('Ce code est incomplet : il compte 30 caractères.');
  return utf8(clean);
};

export const contactKey = async (code) => derive(codeBytes(code), 'contact');
export const recoveryKeys = async (code) => ({ kek: await derive(codeBytes(code), 'recovery-kek'), auth: b64(await derive(codeBytes(code), 'recovery-auth')) });

/** Deux secrets indépendants tirés du mot de passe étiré : l'un ouvre le coffre et reste ici, l'autre sert à se connecter. */
export const passwordKeys = async (master) => ({ kek: await derive(master, 'kek'), auth: b64(await derive(master, 'auth')) });

// ---------------------------------------------------------------- partage de Shamir, GF(256)

const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0); // x × 3 modulo x⁸+x⁴+x³+x+1
  x &= 0xff;
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const div = (a, b) => (a ? EXP[LOG[a] + 255 - LOG[b]] : 0);

/** Découpe un secret en n fragments : k suffisent à le retrouver, k-1 n'apprennent rien. */
export function split(secret, n, k) {
  if (!(k >= 2 && k <= n && n <= 255)) throw new Error('Partage impossible.');
  const parts = Array.from({ length: n }, (_, i) => ({ x: i + 1, y: new Uint8Array(secret.length) }));
  secret.forEach((byte, pos) => {
    const coef = [byte, ...randomBytes(k - 1)];
    for (const p of parts) p.y[pos] = coef.reduceRight((acc, c) => mul(acc, p.x) ^ c, 0);
  });
  return parts.map((p) => `${p.x}.${b64(p.y)}`);
}
export function combine(shares) {
  const parts = [...new Map(shares.map((s) => [Number(s.split('.')[0]), unb64(s.split('.')[1])])).entries()];
  return Uint8Array.from(parts[0][1], (_, pos) =>
    parts.reduce((sum, [xi, y]) => sum ^ mul(y[pos], parts.reduce((l, [xj]) => (xj === xi ? l : mul(l, div(xj, xi ^ xj))), 1)), 0)
  );
}

// ---------------------------------------------------------------- enveloppes

/**
 * Prépare une enveloppe. Chaque enregistrement tire une clé neuve : un destinataire retiré
 * ne peut pas lire la version suivante avec ce qu'il a gardé.
 * recipients : [{ id, code }]. quorum : nombre de proches nécessaires (1 = chacun ouvre seul).
 */
export async function packEnvelope({ id, revision, content, recipients, quorum = 1, vaultKey }) {
  const key = randomBytes(32);
  const room = b64(randomBytes(32));
  const shares = quorum > 1 ? split(key, recipients.length, quorum) : [];
  return {
    revision,
    quorum,
    content: await seal(key, content, `envelope/${id}/${revision}`, 1024),
    ownerKey: await seal(vaultKey, { key: b64(key) }, `envelope-key/${id}`),
    recipients: await Promise.all(
      recipients.map(async (r, i) => ({
        contact: r.id,
        payload: await seal(await contactKey(r.code), quorum > 1 ? { share: shares[i], room } : { key: b64(key) }, `recipient/${id}/${revision}/${r.id}`),
      }))
    ),
  };
}

export async function openOwn({ id, revision, content, ownerKey }, vaultKey) {
  const { key } = await open(vaultKey, ownerKey, `envelope-key/${id}`);
  return open(unb64(key), content, `envelope/${id}/${revision}`);
}

/** Ce que le code d'un proche révèle : la clé entière, ou son fragment et la clé d'échange entre destinataires. */
export const openPayload = async (env, contactId, code) => open(await contactKey(code), env.payload, `recipient/${env.id}/${env.revision}/${contactId}`);

/** Fragment confié aux autres destinataires : le serveur le transmet sans pouvoir le lire. */
export const sealShare = (part, env) => seal(unb64(part.room), { share: part.share }, `share/${env.id}/${env.revision}`);
export const openShare = async (part, env, sealed) => (await open(unb64(part.room), sealed, `share/${env.id}/${env.revision}`)).share;

/** Ouvre une enveloppe avec la clé, ou avec assez de fragments. */
export async function openContent(env, part, others = []) {
  const shares = [...new Set([part.share, ...others].filter(Boolean))];
  if (!part.key && shares.length < env.quorum) return null;
  return open(part.key ? unb64(part.key) : combine(shares), env.content, `envelope/${env.id}/${env.revision}`);
}

export const sealFile = (key, id, bytes) => sealBytes(key, bytes, `file/${id}`);
export const openFile = (file, bytes) => openBytes(unb64(file.key), bytes, `file/${file.id}`);
