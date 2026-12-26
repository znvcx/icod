export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const jsonParse = (s, fallback) => {
  try {
    return s == null ? fallback : JSON.parse(s);
  } catch {
    return fallback;
  }
};

/** Texte libre venu du client : chaîne, sans caractères de contrôle, bornée. */
export const cleanText = (v, max = 500) =>
  String(v ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
export const oneLine = (v, max = 200) => cleanText(String(v ?? '').replace(/[\r\n\t]+/g, ' '), max);

export const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function needUuid(v) {
  if (typeof v !== 'string' || !UUID.test(v)) throw new HttpError(400, 'Identifiant invalide.');
  return v;
}
export function needEmail(v) {
  const s = oneLine(v, 254).toLowerCase();
  if (!EMAIL.test(s)) throw new HttpError(400, 'Cette adresse e-mail n’est pas valide.');
  return s;
}
/** Bloc chiffré par le navigateur (base64url), borné. Le serveur ne peut vérifier que sa forme. */
export function needBlob(v, max = 2048) {
  if (typeof v !== 'string' || v.length < 38 || v.length > max || !/^[A-Za-z0-9_-]+$/.test(v)) throw new HttpError(400, 'Bloc chiffré invalide.');
  return v;
}
/** Secret de 32 octets en base64url. */
export function needSecret(v) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(v)) throw new HttpError(400, 'Secret de connexion invalide.');
  return v;
}
export function needInt(v, min, max, what) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${what} : choisis un nombre entre ${min} et ${max}.`);
  return n;
}
