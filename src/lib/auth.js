import { q } from '../db/index.js';
import { config } from '../config.js';
import { randomToken, sha256 } from './crypto.js';
import { HttpError } from './util.js';
import { getSetting } from '../services/settings.js';

const COOKIE = 'icod_sid';
const MAX_SESSIONS = 20;

function readCookie(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === COOKIE) return v;
  }
  return null;
}
const cookieOptions = (req) => ({ httpOnly: true, sameSite: 'strict', secure: config.secureCookies || req.secure, path: config.basePath });

/** Libellé lisible de l'appareil, d'après l'en-tête User-Agent (« Firefox, Windows »). */
export function deviceLabel(ua = '') {
  const pick = (list) => list.find(([re]) => re.test(ua))?.[1] || '';
  const browser = pick([[/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox\//, 'Firefox'], [/Chrome\//, 'Chrome'], [/Safari\//, 'Safari']]) || 'Navigateur';
  const os = pick([[/iPhone|iPad/, 'iOS'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'macOS'], [/Linux/, 'Linux']]);
  return os ? `${browser}, ${os}` : browser;
}

export function createSession(req, res, userId) {
  const token = randomToken();
  const t = Date.now();
  const ttl = getSetting('sessionDays') * 86_400_000;
  q.run('INSERT INTO sessions (token_hash, user_id, device, created_at, used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', sha256(token), userId, deviceLabel(req.headers['user-agent']), t, t, t + ttl);
  q.run(`DELETE FROM sessions WHERE user_id = ? AND token_hash NOT IN (SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY used_at DESC LIMIT ${MAX_SESSIONS})`, userId, userId);
  res.cookie(COOKIE, token, { ...cookieOptions(req), maxAge: ttl });
}
export const sessionHash = (req) => sha256(readCookie(req) || '');
export function destroySession(req, res) {
  q.run('DELETE FROM sessions WHERE token_hash = ?', sessionHash(req));
  res.clearCookie(COOKIE, cookieOptions(req));
}
export const revokeOtherSessions = (req, userId) => q.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, sessionHash(req));

/** Attache req.user si une session valide existe (compte non suspendu). */
export function loadUser(req, _res, next) {
  if (readCookie(req)) {
    const t = Date.now();
    const hash = sessionHash(req);
    req.user = q.one('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0', hash, t);
    if (req.user && t - (req.user.seen_at || 0) > 300_000) {
      q.run('UPDATE users SET seen_at = ? WHERE id = ?', t, req.user.id);
      q.run('UPDATE sessions SET used_at = ? WHERE token_hash = ?', t, hash);
    }
  }
  next();
}
export function requireAuth(req, _res, next) {
  if (!req.user) throw new HttpError(401, 'Connecte-toi pour continuer.');
  next();
}
export function requireAdmin(req, _res, next) {
  if (req.user?.role !== 'admin') throw new HttpError(403, 'Réservé aux administrateurs.');
  next();
}
/** Protection CSRF : un autre site ne peut pas ajouter cet en-tête sans CORS. */
export function requireHeader(req, _res, next) {
  if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-icod'] !== '1') throw new HttpError(403, 'Requête refusée.');
  next();
}

const attempts = new Map();
export function rateLimit(key, max = 10, windowMs = 15 * 60_000) {
  const t = Date.now();
  const entry = attempts.get(key);
  if (!entry || t > entry.until) return void attempts.set(key, { until: t + windowMs, count: 1 });
  if (++entry.count > max) throw new HttpError(429, 'Trop de tentatives. Réessaie dans quelques minutes.');
}
export const clearLimit = (key) => attempts.delete(key);
let cleanupTimer = null;
/** Lance la purge périodique des tentatives, sessions expirées et fichiers orphelins. */
export function startCleanup() {
  if (cleanupTimer) return;
  cleanupTimer = setInterval(() => {
    const t = Date.now();
    for (const [k, e] of attempts) if (t > e.until) attempts.delete(k);
    q.run('DELETE FROM sessions WHERE expires_at <= ?', t);
    // Pièces jointes envoyées puis jamais rattachées à une enveloppe.
    q.run('DELETE FROM files WHERE envelope_id IS NULL AND created_at < ?', t - 86_400_000);
  }, 10 * 60_000).unref();
}
